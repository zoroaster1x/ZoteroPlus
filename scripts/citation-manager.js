/**
 * ZoteroPlus - Citation Manager
 *
 * Core citation management service ported from LibreOffice Zotero plugin.
 * Handles citation insertion, editing, deletion tracking, bibliography
 * generation, and document field synchronization.
 *
 * Key improvement over the existing OnlyOffice plugin: proper tracking of
 * deleted citations so bibliography stays in sync with document content.
 */

// eslint-disable-next-line no-var
var CitationManager = (function () {
    "use strict";

    // Field prefixes/suffixes matching Zotero's format
    var CIT_PREFIX = "ZOTERO_ITEM";
    var CIT_SUFFIX = "CSL_CITATION";
    var BIB_PREFIX = "ZOTERO_BIBL";
    var BIB_SUFFIX = "CSL_BIBLIOGRAPHY";
    var CIT_PREFIX_OLD = "ZOTERO_CITATION";
    var BIB_PREFIX_OLD = "ZOTERO_BIBLIOGRAPHY";

    // Storage for citation data
    var _citationItems = {};   // id -> citation item data
    var _citationOrder = [];   // ordered list of citation IDs for numbering
    var _citationClusterCount = 0; // number of citation clusters in document
    var _formatter = null;     // CSL.Engine instance
    var _notesStyle = null;    // "footnotes", "endnotes", or null (inline)
    var _styleFormat = null;   // "note" or other

    // CSL-JSON property keys used when building itemData from flat objects
    var CSL_ITEM_KEYS = ["type", "title", "author", "editor", "issued", "container-title",
        "volume", "issue", "page", "DOI", "URL", "abstract", "publisher",
        "publisher-place", "edition", "ISBN", "ISSN", "accessed",
        "collection-title", "number-of-pages", "title-short", "shortTitle",
        "note", "language", "source", "event-place", "genre", "medium",
        "number", "section", "archive", "archive_location", "call-number",
        "event", "event-date"];

    // Settings references
    var _localesManager = null;
    var _stylesManager = null;

    /**
     * Track the last known set of field IDs in the document.
     * On refresh, compare with current fields to detect deletions.
     */
    var _lastKnownFieldIds = new Set();

    // ========== Document Field API Wrappers ==========

    /**
     * Add a custom field to the document at cursor position
     */
    function _addAddinField(field) {
        return new Promise(function (resolve) {
            window.Asc.plugin.executeMethod("AddAddinField", [field], resolve);
        });
    }

    /**
     * Get all custom fields from the document
     */
    function _getAllAddinFields() {
        return new Promise(function (resolve) {
            window.Asc.plugin.executeMethod("GetAllAddinFields", null, resolve);
        });
    }

    /**
     * Update multiple fields at once
     */
    function _updateAddinFields(fields) {
        return new Promise(function (resolve) {
            window.Asc.plugin.executeMethod("UpdateAddinFields", [fields], resolve);
        });
    }

    /**
     * Remove field wrapper (convert to plain text)
     */
    function _removeFieldWrapper(fieldId) {
        return new Promise(function (resolve) {
            window.Asc.plugin.executeMethod("RemoveFieldWrapper", [fieldId], resolve);
        });
    }

    // ========== CSL Citation Object ==========

    /**
     * Create a CSL citation wrapper
     */
    function CSLCitation(index, citationId) {
        this.citationID = citationId || ("citation_" + Date.now() + "_" + Math.random().toString(36).substr(2, 9));
        this.citationItems = [];
        this.properties = {
            noteIndex: index || 0,
            formattedCitation: ""
        };
    }

    CSLCitation.prototype.addItem = function (item) {
        this.citationItems.push(item);
    };

    CSLCitation.prototype.getCitationItems = function () {
        return this.citationItems;
    };

    CSLCitation.prototype.getInfoForCitationCluster = function () {
        return this.citationItems.map(function (item) {
            var info = { id: item.id };
            if (item.prefix) info.prefix = item.prefix;
            if (item.suffix) info.suffix = item.suffix;
            if (item.locator) info.locator = item.locator;
            if (item.label) info.label = item.label;
            if (item["suppress-author"]) info["suppress-author"] = true;
            return info;
        });
    };

    CSLCitation.prototype.toJSON = function () {
        return {
            citationID: this.citationID,
            citationItems: this.citationItems.map(function (item) {
                var obj = { id: item.id };
                if (item.uris) obj.uris = item.uris;
                if (item.itemData) obj.itemData = item.itemData;
                if (item.prefix) obj.prefix = item.prefix;
                if (item.suffix) obj.suffix = item.suffix;
                if (item.locator) obj.locator = item.locator;
                if (item.label) obj.label = item.label;
                if (item["suppress-author"]) obj["suppress-author"] = true;
                if (item.userID) obj.userID = item.userID;
                if (item.groupID) obj.groupID = item.groupID;
                return obj;
            }),
            properties: this.properties
        };
    };

    CSLCitation.prototype.fillFromObject = function (obj) {
        var count = 0;
        if (obj.citationItems) {
            // Full citation object
            var self = this;
            obj.citationItems.forEach(function (item) {
                self.citationItems.push(item);
                count++;
            });
            if (obj.citationID) this.citationID = obj.citationID;
            if (obj.properties) {
                this.properties = Object.assign(this.properties, obj.properties);
            }
        } else if (obj.id !== undefined) {
            // Single item
            this.citationItems.push(obj);
            count++;
        }
        return count;
    };

    // ========== Field Parsing ==========

    /**
     * Extract JSON data from a field's Value string
     */
    function _extractFieldData(field) {
        var value = field.Value;
        var startIdx = value.indexOf("{");
        var endIdx = value.lastIndexOf("}");
        if (startIdx !== -1 && endIdx > startIdx) {
            try {
                return JSON.parse(value.slice(startIdx, endIdx + 1));
            } catch (e) {
                console.warn("ZoteroPlus: Failed to parse field data", e);
            }
        }
        return null;
    }

    /**
     * Check if a field is a citation field
     */
    function _isCitationField(field) {
        return field.Value.indexOf(CIT_PREFIX) !== -1 ||
               field.Value.indexOf(CIT_PREFIX_OLD) !== -1;
    }

    /**
     * Check if a field is a bibliography field
     */
    function _isBibliographyField(field) {
        return field.Value.indexOf(BIB_PREFIX) !== -1 ||
               field.Value.indexOf(BIB_PREFIX_OLD) !== -1;
    }

    /**
     * Get all Zotero fields from the document
     */
    function _getZoteroFields() {
        return _getAllAddinFields().then(function (fields) {
            if (!fields || !fields.length) return [];
            return fields.filter(function (f) {
                return _isCitationField(f) || _isBibliographyField(f);
            });
        });
    }

    // ========== Super/Sub Script Handling ==========

    /**
     * Remove <sup> and <sub> tags, record positions for later formatting
     */
    function _removeSuperSubTags(text) {
        var positions = [];
        var currentIndex = 0;

        // Process <sup> tags
        var processed = text.replace(/<sup\b[^>]*>([^<]*)<\/sup>/gi, function (match, content, offset) {
            var start = offset + currentIndex;
            positions.push({ type: "sup", content: content, start: start, end: start + content.length });
            currentIndex += content.length - match.length;
            return content;
        });

        // Reset for <sub>
        currentIndex = 0;
        processed = processed.replace(/<sub\b[^>]*>([^<]*)<\/sub>/gi, function (match, content, offset) {
            var start = offset + currentIndex;
            positions.push({ type: "sub", content: content, start: start, end: start + content.length });
            currentIndex += content.length - match.length;
            return content;
        });

        positions.sort(function (a, b) { return a.start - b.start; });
        return { text: processed, positions: positions };
    }

    /**
     * Apply super/subscript formatting using OnlyOffice API
     */
    function _applySuperSubPositions(positions) {
        if (!positions || !positions.length) return Promise.resolve();

        return new Promise(function (resolve) {
            Asc.scope.positions = positions;
            Asc.plugin.callCommand(
                function () {
                    var doc = Api.GetDocument();
                    var run = doc.GetCurrentRun();
                    if (run) {
                        Asc.scope.positions.forEach(function (pos) {
                            var range = run.GetRange(pos.start, pos.end);
                            range.SetVertAlign(pos.type === "sup" ? "superscript" : "subscript");
                        });
                    }
                },
                false, // isClose
                true,  // isCalc
                resolve
            );
        });
    }

    // ========== Formatter Management ==========

    /**
     * Initialize or update the CSL formatter engine
     */
    function _updateFormatter() {
        if (!_localesManager || !_stylesManager) return;

        var styleId = _stylesManager.getLastUsedStyleId();
        var styleXml = _stylesManager.getCachedStyle(styleId);

        if (!styleXml) {
            console.warn("ZoteroPlus: No cached style for", styleId, "- formatter not updated");
            return;
        }

        var arrIds = Object.keys(_citationItems);

        try {
            _formatter = new CSL.Engine(
                {
                    retrieveLocale: function (id) {
                        var locale = _localesManager.getLocale(id);
                        return locale || _localesManager.getLocale();
                    },
                    retrieveItem: function (id) {
                        var item = _citationItems[id];
                        if (!item) return null;
                        // Return flat JSON for citeproc
                        var flat = Object.assign({}, item);
                        if (item.itemData) {
                            flat = Object.assign(flat, item.itemData);
                        }
                        flat.id = id;
                        return flat;
                    }
                },
                styleXml,
                _localesManager.getLastUsedLanguage(),
                true
            );
        } catch (e) {
            console.error("ZoteroPlus: Failed to create CSL engine", e);
            _formatter = null;
            return;
        }

        if (arrIds.length) {
            _formatter.updateItems(arrIds);
        }
    }

    // ========== Core Operations ==========

    /**
     * Insert selected citations into the document
     * Matches LibreOffice's addEditCitation command
     */
    function insertCitations(selectedItems) {
        // Use sequential citation cluster count for noteIndex (not item count)
        _citationClusterCount++;
        var citation = new CSLCitation(_citationClusterCount, "");

        // Items from search are already in CSL-JSON format (from csljson API format)
        // Fill citation directly from them - do NOT double-fill
        selectedItems.forEach(function (item) {
            // Ensure itemData is set for the retrieveItem callback
            var citItem = Object.assign({}, item);
            if (!citItem.itemData) {
                // Build itemData from flat CSL-JSON properties
                citItem.itemData = {};
                CSL_ITEM_KEYS.forEach(function (k) {
                    if (citItem[k] !== undefined) {
                        citItem.itemData[k] = citItem[k];
                    }
                });
            }
            citation.fillFromObject(citItem);
        });

        return _formatAndInsertCitation(citation);
    }

    /**
     * Get full item data from Zotero API
     */
    function _getFullItemData(items) {
        var userItems = [];
        var groupItems = {};

        items.forEach(function (item) {
            if (item.userID) {
                userItems.push(item.id);
            } else if (item.groupID) {
                if (!groupItems[item.groupID]) groupItems[item.groupID] = [];
                groupItems[item.groupID].push(item.id);
            }
        });

        var promises = [];

        if (userItems.length) {
            promises.push(
                ZoteroConnector.getItemsByKeys(userItems, "json")
                    .then(function (res) { return res.items || []; })
            );
        }

        Object.keys(groupItems).forEach(function (gid) {
            promises.push(
                ZoteroConnector.getGroupItemsByKeys(gid, groupItems[gid], "json")
                    .then(function (res) { return res.items || []; })
            );
        });

        return Promise.all(promises).then(function (results) {
            var all = [];
            results.forEach(function (r) { all = all.concat(r); });
            return all;
        });
    }

    /**
     * Format and insert a citation into the document
     */
    function _formatAndInsertCitation(citation) {
        var keys = [];
        var keysForCluster = [];
        var needUpdate = false;

        citation.getCitationItems().forEach(function (item) {
            if (!_citationItems[item.id]) {
                needUpdate = true;
            }
            _citationItems[item.id] = item;
            keys.push(item.id);
            keysForCluster.push(_getInfoForCluster(item));
        });

        // Ensure formatter is initialized
        if (!_formatter) {
            _updateFormatter();
        }

        if (needUpdate) {
            var allIds = Object.keys(_citationItems);
            if (_formatter) _formatter.updateItems(allIds);
        }

        // Generate formatted text
        var formattedText = "";
        var supSub = { text: "", positions: [] };
        if (_formatter) {
            try {
                var rawHtml = _formatter.makeCitationCluster(keysForCluster);
                // Extract sup/sub positions from HTML before converting to plain text
                supSub = _removeSuperSubTags(rawHtml);
                var tempDiv = document.createElement("div");
                tempDiv.innerHTML = supSub.text;
                formattedText = tempDiv.innerText;
            } catch (e) {
                console.error("ZoteroPlus: Citation formatting error", e);
                formattedText = keys.map(function (k) { return "[" + k + "]"; }).join("; ");
            }
        } else {
            console.warn("ZoteroPlus: No formatter available, using raw keys");
            formattedText = keys.map(function (k) { return "[" + k + "]"; }).join("; ");
        }

        citation.properties.formattedCitation = formattedText;

        // Handle notes style
        if (_styleFormat === "note" && _notesStyle) {
            if (_notesStyle === "footnotes") {
                window.Asc.plugin.callCommand(function () {
                    var oDocument = Api.GetDocument();
                    oDocument.AddFootnote();
                });
            } else if (_notesStyle === "endnotes") {
                window.Asc.plugin.callCommand(function () {
                    var oDocument = Api.GetDocument();
                    oDocument.AddEndnote();
                });
            }
        }

        // Build the field
        var field = {
            Value: CIT_PREFIX + " " + CIT_SUFFIX + JSON.stringify(citation.toJSON()),
            Content: formattedText
        };

        return _addAddinField(field).then(function () {
            if (supSub.positions.length) {
                return _applySuperSubPositions(supSub.positions);
            }
        }).then(function () {
            return keys;
        });
    }

    function _getInfoForCluster(item) {
        var info = { id: item.id };
        if (item.prefix) info.prefix = item.prefix;
        if (item.suffix) info.suffix = item.suffix;
        if (item.locator) info.locator = item.locator;
        if (item.label) info.label = item.label;
        if (item["suppress-author"]) info["suppress-author"] = true;
        return info;
    }

    /**
     * Synchronize storage with document fields.
     * KEY IMPROVEMENT: Detects deleted fields and removes them from storage
     * so bibliography stays in sync. This is what the existing OnlyOffice
     * Zotero plugin fails to do.
     *
     * Detection methods:
     * 1. Entire field deleted from document → not returned by GetAllAddinFields
     * 2. Field content cleared by user (empty/whitespace) → remove the field
     * 3. Items removed from multi-item citation via Edit Citation UI → handled by edit flow
     */
    function _synchronizeWithDocument() {
        _citationItems = {};
        _citationOrder = [];
        _citationClusterCount = 0;

        return _getZoteroFields().then(function (fields) {
            var bibField = null;
            var bibFieldValue = " ";
            var citationFields = [];
            var emptyFieldIds = [];
            var currentFieldIds = new Set();
            var noteIndex = 0;  // Sequential citation cluster index (for proper ibid/subsequent tracking)

            // Separate citation and bibliography fields
            fields.forEach(function (field) {
                currentFieldIds.add(field.FieldId);

                if (_isBibliographyField(field)) {
                    bibField = field;
                    var data = _extractFieldData(field);
                    if (data && typeof data === "object" && Object.keys(data).length > 0) {
                        bibFieldValue = JSON.stringify(data);
                    }
                } else if (_isCitationField(field)) {
                    // DELETION DETECTION: If the user cleared the field's visible
                    // text (Content), treat it as a deleted citation.
                    var content = (field.Content || "").trim();
                    if (!content) {
                        console.log("ZoteroPlus: Detected emptied citation field:", field.FieldId);
                        emptyFieldIds.push(field.FieldId);
                    } else {
                        citationFields.push(field);
                    }
                }
            });

            // DELETION DETECTION: Compare with last known fields
            // Any field ID that was in _lastKnownFieldIds but not in currentFieldIds
            // means the user deleted that citation from the document.
            if (_lastKnownFieldIds.size > 0) {
                _lastKnownFieldIds.forEach(function (oldId) {
                    if (!currentFieldIds.has(oldId)) {
                        console.log("ZoteroPlus: Detected deleted field:", oldId);
                    }
                });
            }
            _lastKnownFieldIds = currentFieldIds;

            // Remove empty fields from document (unwrap the field wrapper)
            var removePromises = emptyFieldIds.map(function (id) {
                return _removeFieldWrapper(id);
            });

            return Promise.all(removePromises).then(function () {
                // Parse each citation field and rebuild storage
                var fieldsWithCitations = citationFields.map(function (field) {
                    var data = _extractFieldData(field);
                    if (!data) {
                        return { field: Object.assign({}, field), citation: null };
                    }

                    // Use sequential noteIndex for proper subsequent/ibid tracking
                    noteIndex++;
                    var citation = new CSLCitation(noteIndex, data.citationID || "");

                    if (data.citationItems) {
                        citation.fillFromObject(data);
                    } else {
                        // Old format single item
                        citation.fillFromObject(data);
                    }

                    citation.getCitationItems().forEach(function (item) {
                        _citationItems[item.id] = item;
                        if (_citationOrder.indexOf(item.id) === -1) {
                            _citationOrder.push(item.id);
                        }
                    });

                    return { field: Object.assign({}, field), citation: citation };
                });

                // Track total citation cluster count for proper noteIndex on new insertions
                _citationClusterCount = noteIndex;

                // Update formatter with current items
                _updateFormatter();

                // Reformat all citations (handle superscript in HTML output)
                var updatedFields = fieldsWithCitations.map(function (entry) {
                    if (!entry.citation || !_formatter) return entry.field;

                    var keysL = entry.citation.getInfoForCitationCluster();
                    try {
                        var rawHtml = _formatter.makeCitationCluster(keysL);
                        // Extract sup/sub before converting to text
                        var supSub = _removeSuperSubTags(rawHtml);
                        var tempDiv = document.createElement("div");
                        tempDiv.innerHTML = supSub.text;
                        var newContent = tempDiv.innerText;
                        entry.field.Content = newContent;
                    } catch (e) {
                        console.warn("ZoteroPlus: Failed to format citation", e);
                        return entry.field;
                    }

                    entry.field.Value = CIT_PREFIX + " " + CIT_SUFFIX + JSON.stringify(entry.citation.toJSON());

                    return entry.field;
                });

                return {
                    citationFields: citationFields,
                    updatedFields: updatedFields,
                    bibField: bibField,
                    bibFieldValue: bibFieldValue
                };
            });
        });
    }

    /**
     * Generate bibliography text.
     * Returns an object: { text: string, supSubPositions: Array }
     * The text has extra whitespace cleaned, and bibliography entries
     * separated by proper newlines (not Shift+Enter / <br>).
     */
    function _makeBibliography() {
        // Ensure formatter is initialized
        if (!_formatter) {
            _updateFormatter();
        }
        if (!_formatter) return { text: "", supSubPositions: [] };

        try {
            var bibObject = _formatter.makeBibliography();
            if (!bibObject || bibObject === false) return { text: "", supSubPositions: [] };

            var entries = [];
            for (var i = 0; i < bibObject[0].entry_ids.length; i++) {
                var bibText = bibObject[1][i];
                // Remove extra newlines within each entry
                while (bibText.indexOf("\n") !== bibText.lastIndexOf("\n")) {
                    bibText = bibText.replace(/\n/, "");
                }
                // Strip remaining newlines and trim whitespace
                bibText = bibText.replace(/\n/g, "").trim();
                entries.push(bibText);
            }

            // Join entries with HTML, then extract text with sup/sub preserved
            var fullHtml = entries.join("\n");

            // Process <sup> and <sub> tags before converting to text
            var supSub = _removeSuperSubTags(fullHtml);

            // Now convert remaining HTML to plain text
            var tempDiv = document.createElement("div");
            tempDiv.innerHTML = supSub.text;
            var plainText = tempDiv.innerText;

            // Clean up: remove all leading whitespace from the start of each line
            // Fix: Issue #360/#326 - extra spaces at beginning of bibliography entries
            plainText = plainText.replace(/^[ \t]+/gm, "");

            return { text: plainText, supSubPositions: supSub.positions };
        } catch (e) {
            if (_stylesManager && !_stylesManager.doesStyleHaveBibliography()) {
                return { text: "", supSubPositions: [] };
            }
            console.error("ZoteroPlus: Failed to generate bibliography", e);
            throw new Error("Failed to apply this style.");
        }
    }

    /**
     * Update all citations and optionally insert/update bibliography
     * This is the main "refresh" / "sync" operation.
     *
     * @param {boolean} updateAll - Whether to update all citation text
     * @param {boolean} insertBib - Whether to insert/update bibliography
     * @param {boolean} skipBibUpdate - If true, skip updating an existing bibliography field
     *   (used after citation insertion to avoid cursor jump to bibliography - Issue #335)
     */
    function updateCslItems(updateAll, insertBib, skipBibUpdate) {
        return _synchronizeWithDocument().then(function (info) {
            var updatedFields = info.updatedFields;
            var bibField = info.bibField;
            var bibFieldValue = info.bibFieldValue;

            if (!updateAll && !insertBib) {
                return [];
            }

            if (bibField && !skipBibUpdate) {
                // Update existing bibliography
                if (updatedFields.length === 0) {
                    bibField.Content = "No citations in document.";
                } else {
                    var bibResult = _makeBibliography();
                    bibField.Content = bibResult.text;
                }
                updatedFields.push(bibField);
            } else if (insertBib) {
                // Insert new bibliography
                var bibResult = _makeBibliography();
                var bibText = bibResult.text;
                if (updatedFields.length === 0) {
                    bibText = "No citations in document.";
                }

                if (_stylesManager && !_stylesManager.doesStyleHaveBibliography()) {
                    throw new Error("The current bibliographic style does not describe the bibliography");
                }

                var newBibField = {
                    Value: BIB_PREFIX + bibFieldValue + BIB_SUFFIX,
                    Content: bibText
                };

                return _addAddinField(newBibField).then(function () {
                    if (bibResult.supSubPositions && bibResult.supSubPositions.length) {
                        return _applySuperSubPositions(bibResult.supSubPositions);
                    }
                }).then(function () {
                    return updatedFields;
                });
            }

            return updatedFields;
        }).then(function (updatedFields) {
            if (updatedFields && updatedFields.length) {
                return _updateAddinFields(updatedFields);
            }
        });
    }

    /**
     * Save all citations as plain text (unlink citations)
     * Matches LibreOffice's removeCodes command
     */
    function saveAsText() {
        return _getZoteroFields().then(function (fields) {
            if (!fields.length) {
                window.Asc.plugin.executeCommand("close", "");
                return false;
            }

            var remaining = fields.length;
            return new Promise(function (resolve) {
                fields.forEach(function (field) {
                    _removeFieldWrapper(field.FieldId).then(function () {
                        remaining--;
                        if (remaining === 0) {
                            resolve(true);
                            window.Asc.plugin.executeCommand("close", "");
                        }
                    });
                });
            });
        });
    }

    /**
     * Insert a note (footnote citation)
     * Matches LibreOffice's addNote command
     */
    function insertNote(selectedItems) {
        var savedNotesStyle = _notesStyle;
        var savedStyleFormat = _styleFormat;
        _notesStyle = "footnotes";
        _styleFormat = "note";

        return insertCitations(selectedItems).then(function (keys) {
            _notesStyle = savedNotesStyle;
            _styleFormat = savedStyleFormat;
            return keys;
        }).catch(function (err) {
            _notesStyle = savedNotesStyle;
            _styleFormat = savedStyleFormat;
            throw err;
        });
    }

    // ========== Configuration ==========

    function setLocalesManager(lm) { _localesManager = lm; }
    function setStylesManager(sm) { _stylesManager = sm; }
    function setNotesStyle(style) { _notesStyle = style; }
    function setStyleFormat(format) { _styleFormat = format; }
    function getFormatter() { return _formatter; }
    function getCitationItems() { return _citationItems; }

    /**
     * Get all citation fields currently in the document, parsed.
     * Returns array of { fieldId, citationItems: [{id, title, ...}], content }
     */
    function getDocumentCitationFields() {
        return _getZoteroFields().then(function (fields) {
            var result = [];
            fields.forEach(function (field) {
                if (!_isCitationField(field)) return;
                var data = _extractFieldData(field);
                if (!data) return;
                var items = data.citationItems || [];
                if (!items.length && data.id !== undefined) {
                    items = [data];
                }
                result.push({
                    fieldId: field.FieldId,
                    content: field.Content || "",
                    citationItems: items
                });
            });
            return result;
        });
    }

    /**
     * Update a specific citation field to contain only the given items.
     * Used when the user edits a citation to remove/add items.
     * @param {string} fieldId - The field ID to update
     * @param {Array} newItems - The items that should remain in this citation
     */
    function editCitationField(fieldId, newItems) {
        return _getZoteroFields().then(function (fields) {
            var targetField = null;
            fields.forEach(function (f) {
                if (f.FieldId === fieldId) targetField = f;
            });
            if (!targetField) {
                throw new Error("Citation field not found");
            }

            if (!newItems || !newItems.length) {
                // No items left — remove the field entirely
                return _removeFieldWrapper(fieldId);
            }

            // Build new citation
            var data = _extractFieldData(targetField);
            var citation = new CSLCitation(0, data ? data.citationID : "");

            newItems.forEach(function (item) {
                var citItem = Object.assign({}, item);
                if (!citItem.itemData) {
                    citItem.itemData = {};
                    CSL_ITEM_KEYS.forEach(function (k) {
                        if (citItem[k] !== undefined) citItem.itemData[k] = citItem[k];
                    });
                }
                citation.addItem(citItem);
            });

            // Update _citationItems
            citation.getCitationItems().forEach(function (item) {
                _citationItems[item.id] = item;
            });

            // Ensure formatter is initialized
            if (!_formatter) _updateFormatter();
            if (_formatter) {
                _formatter.updateItems(Object.keys(_citationItems));
            }

            // Format
            var keysForCluster = citation.getInfoForCitationCluster();
            var formattedText = "";
            if (_formatter) {
                try {
                    var rawHtml = _formatter.makeCitationCluster(keysForCluster);
                    // Extract sup/sub before converting to text
                    var supSub = _removeSuperSubTags(rawHtml);
                    var tempDiv = document.createElement("div");
                    tempDiv.innerHTML = supSub.text;
                    formattedText = tempDiv.innerText;
                } catch (e) {
                    formattedText = newItems.map(function (it) { return it.title || it.id; }).join("; ");
                }
            } else {
                formattedText = newItems.map(function (it) { return it.title || it.id; }).join("; ");
            }

            citation.properties.formattedCitation = formattedText;

            targetField.Content = formattedText;
            targetField.Value = CIT_PREFIX + " " + CIT_SUFFIX + JSON.stringify(citation.toJSON());

            return _updateAddinFields([targetField]);
        });
    }

    return {
        insertCitations: insertCitations,
        insertNote: insertNote,
        updateCslItems: updateCslItems,
        saveAsText: saveAsText,
        setLocalesManager: setLocalesManager,
        setStylesManager: setStylesManager,
        setNotesStyle: setNotesStyle,
        setStyleFormat: setStyleFormat,
        getFormatter: getFormatter,
        getCitationItems: getCitationItems,
        getDocumentCitationFields: getDocumentCitationFields,
        editCitationField: editCitationField,
        CSLCitation: CSLCitation
    };
})();
