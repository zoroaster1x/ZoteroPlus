/**
 * ZoteroPlus - Main Application
 *
 * Faithful port of the LibreOffice Zotero plugin to OnlyOffice.
 * Provides sidebar UI with all LibreOffice Zotero toolbar functionality:
 * - Add/Edit Citation
 * - Add Note
 * - Add/Edit Bibliography
 * - Refresh
 * - Set Document Preferences
 * - Unlink Citations
 *
 * Key improvements over existing OnlyOffice Zotero plugin:
 * - Proper deletion tracking (citations removed from document are detected)
 * - Bibliography stays in sync with document content
 * - No requirement for localhost permissions (local mode works via connector)
 * - Full sidebar UI matching LibreOffice's familiar workflow
 */

(function () {
    "use strict";

    // ========== State ==========

    var currentState = "login"; // "login", "main", "settings"
    var lastSearch = { text: "", groups: [], groupsHash: "" };
    var lastSearchResult = null;
    var lastGroupResults = [];
    var selectedItems = {};     // id -> item
    var isOperationInProgress = false;

    // ========== DOM Elements ==========

    var els = {};

    function initElements() {
        // States
        els.loader = document.getElementById("loader");
        els.loginState = document.getElementById("loginState");
        els.mainState = document.getElementById("mainState");
        els.settingsState = document.getElementById("settingsState");

        // Error
        els.errorBanner = document.getElementById("errorBanner");
        els.errorText = document.getElementById("errorText");
        els.errorClose = document.getElementById("errorClose");

        // Login
        els.connectionStatus = document.getElementById("connectionStatus");
        els.statusIndicator = document.getElementById("statusIndicator");
        els.statusText = document.getElementById("statusText");
        els.tabLocal = document.getElementById("tabLocal");
        els.tabOnline = document.getElementById("tabOnline");
        els.localMode = document.getElementById("localMode");
        els.onlineMode = document.getElementById("onlineMode");
        els.btnConnectLocal = document.getElementById("btnConnectLocal");
        els.btnConnectOnline = document.getElementById("btnConnectOnline");
        els.apiKeyInput = document.getElementById("apiKeyInput");

        // Toolbar
        els.btnAddCitation = document.getElementById("btnAddCitation");
        els.btnAddNote = document.getElementById("btnAddNote");
        els.btnAddBibliography = document.getElementById("btnAddBibliography");
        els.btnRefresh = document.getElementById("btnRefresh");
        els.btnSetDocPrefs = document.getElementById("btnSetDocPrefs");
        els.btnUnlinkCitations = document.getElementById("btnUnlinkCitations");

        // Search
        els.searchInput = document.getElementById("searchInput");
        els.btnSearch = document.getElementById("btnSearch");
        els.librarySelect = document.getElementById("librarySelect");

        // Results
        els.resultsList = document.getElementById("resultsList");
        els.noResults = document.getElementById("noResults");
        els.loadMoreContainer = document.getElementById("loadMoreContainer");
        els.btnLoadMore = document.getElementById("btnLoadMore");

        // Selected
        els.selectedList = document.getElementById("selectedList");
        els.selectedCount = document.getElementById("selectedCount");

        // Action buttons
        els.btnInsertCitation = document.getElementById("btnInsertCitation");
        els.btnInsertBibliography = document.getElementById("btnInsertBibliography");
        els.btnRefreshAll = document.getElementById("btnRefreshAll");
        els.btnSaveAsText = document.getElementById("btnSaveAsText");

        // Footer
        els.btnReconfigure = document.getElementById("btnReconfigure");
        els.btnSettings = document.getElementById("btnSettings");

        // Settings
        els.btnBackFromSettings = document.getElementById("btnBackFromSettings");
        els.styleSelect = document.getElementById("styleSelect");
        els.styleFilterInput = document.getElementById("styleFilterInput");
        els.languageSelect = document.getElementById("languageSelect");
        els.cslFileInput = document.getElementById("cslFileInput");
        els.btnUploadStyle = document.getElementById("btnUploadStyle");
        els.btnSaveSettings = document.getElementById("btnSaveSettings");
        els.autoDisplayItems = document.getElementById("autoDisplayItems");
    }

    // ========== State Management ==========

    function showState(state) {
        currentState = state;
        els.loginState.classList.add("hidden");
        els.mainState.classList.add("hidden");
        els.settingsState.classList.add("hidden");

        if (state === "login") els.loginState.classList.remove("hidden");
        else if (state === "main") els.mainState.classList.remove("hidden");
        else if (state === "settings") els.settingsState.classList.remove("hidden");
    }

    function showLoader(text) {
        els.loader.classList.remove("hidden");
        if (text) {
            els.loader.querySelector(".loader-text").textContent = text;
        }
    }

    function hideLoader() {
        els.loader.classList.add("hidden");
    }

    function showError(message) {
        if (!message) {
            els.errorBanner.classList.add("hidden");
            return;
        }
        els.errorText.textContent = message;
        els.errorBanner.classList.remove("hidden");
        setTimeout(function () {
            els.errorBanner.classList.add("hidden");
        }, 5000);
    }

    function setOperationInProgress(inProgress) {
        isOperationInProgress = inProgress;
        var btns = [
            els.btnAddCitation, els.btnAddNote, els.btnAddBibliography,
            els.btnRefresh, els.btnUnlinkCitations,
            els.btnInsertBibliography, els.btnRefreshAll, els.btnSaveAsText
        ];
        btns.forEach(function (btn) {
            if (btn) btn.disabled = inProgress;
        });
        if (!inProgress) {
            updateInsertButton();
        } else {
            els.btnInsertCitation.disabled = true;
        }
    }

    // ========== Login & Connection ==========

    function initLogin() {
        // Tab switching
        els.tabLocal.addEventListener("click", function () {
            els.tabLocal.classList.add("active");
            els.tabOnline.classList.remove("active");
            els.localMode.classList.remove("hidden");
            els.onlineMode.classList.add("hidden");
        });

        els.tabOnline.addEventListener("click", function () {
            els.tabOnline.classList.add("active");
            els.tabLocal.classList.remove("active");
            els.onlineMode.classList.remove("hidden");
            els.localMode.classList.add("hidden");
        });

        // Connect local
        els.btnConnectLocal.addEventListener("click", function () {
            showLoader("Connecting to Zotero...");
            ZoteroConnector.connectLocal().then(function () {
                onConnected();
            }).catch(function (err) {
                hideLoader();
                showError(err.message || "Failed to connect to Zotero");
            });
        });

        // Connect online
        els.btnConnectOnline.addEventListener("click", function () {
            var key = els.apiKeyInput.value.trim();
            if (!key) {
                showError("Please enter your API key");
                return;
            }
            showLoader("Validating API key...");
            ZoteroConnector.connectOnline(key).then(function () {
                onConnected();
            }).catch(function (err) {
                hideLoader();
                showError(err.message || "Failed to connect");
            });
        });

        // Enter key on API input
        els.apiKeyInput.addEventListener("keydown", function (e) {
            if (e.key === "Enter") {
                els.btnConnectOnline.click();
            }
        });

        // Start status checker
        ZoteroConnector.startStatusChecker(function (status) {
            updateConnectionStatus(status);
        });

        // Try auto-connect with saved settings
        if (ZoteroConnector.loadSavedSettings()) {
            showLoader("Reconnecting...");
            var checkPromise = ZoteroConnector.isOnline()
                ? ZoteroConnector.checkOnlineAvailability()
                : ZoteroConnector.checkLocalAvailability();

            checkPromise.then(function (available) {
                if (available) {
                    onConnected();
                } else {
                    hideLoader();
                    showState("login");
                }
            });
        } else {
            hideLoader();
            showState("login");
        }
    }

    function updateConnectionStatus(status) {
        els.statusIndicator.classList.remove("connected", "disconnected", "checking");

        if (status.local) {
            els.statusIndicator.classList.add("connected");
            els.statusText.textContent = "Zotero is running";
        } else if (status.online) {
            els.statusIndicator.classList.add("connected");
            els.statusText.textContent = "Zotero online available";
        } else {
            els.statusIndicator.classList.add("disconnected");
            els.statusText.textContent = "Zotero not detected";
        }
    }

    function onConnected() {
        // Initialize settings and load styles
        SettingsManager.init().then(function () {
            // Load groups for library selector
            return ZoteroConnector.getUserGroups();
        }).then(function (groups) {
            populateLibrarySelector(groups);
            populateSettingsUI();
            hideLoader();
            showState("main");

            // Auto-load items for the default selection if auto-display is enabled
            if (SettingsManager.getAutoDisplayItems()) {
                loadAllItems();
            }
        }).catch(function (err) {
            console.error("ZoteroPlus: Init error", err);
            hideLoader();
            showState("main");
        });
    }

    // ========== Library Selector ==========

    function populateLibrarySelector(groups) {
        // Clear existing options except "My Library"
        while (els.librarySelect.options.length > 1) {
            els.librarySelect.remove(1);
        }

        // Fetch collections (sub-libraries) and add them
        ZoteroConnector.getUserCollections().then(function (collections) {
            if (collections && collections.length) {
                // Build tree structure
                var topLevel = collections.filter(function (c) { return !c.parentCollection; });
                var childMap = {};
                collections.forEach(function (c) {
                    if (c.parentCollection) {
                        if (!childMap[c.parentCollection]) childMap[c.parentCollection] = [];
                        childMap[c.parentCollection].push(c);
                    }
                });

                if (topLevel.length) {
                    var collSep = document.createElement("option");
                    collSep.disabled = true;
                    collSep.textContent = "── Collections ──";
                    els.librarySelect.appendChild(collSep);

                    function addCollectionOptions(items, indent) {
                        items.forEach(function (coll) {
                            var opt = document.createElement("option");
                            opt.value = "collection:" + coll.key;
                            opt.textContent = indent + coll.name;
                            els.librarySelect.appendChild(opt);

                            if (childMap[coll.key]) {
                                addCollectionOptions(childMap[coll.key], indent + "  ");
                            }
                        });
                    }
                    addCollectionOptions(topLevel, "");
                }
            }

            // Add groups after collections
            if (groups && groups.length) {
                var separator = document.createElement("option");
                separator.disabled = true;
                separator.textContent = "── Groups ──";
                els.librarySelect.appendChild(separator);

                groups.forEach(function (group) {
                    var opt = document.createElement("option");
                    opt.value = "group:" + String(group.id);
                    opt.textContent = group.name;
                    els.librarySelect.appendChild(opt);
                });
            }
        }).catch(function () {
            // If collections fail, still add groups
            if (groups && groups.length) {
                var separator = document.createElement("option");
                separator.disabled = true;
                separator.textContent = "── Groups ──";
                els.librarySelect.appendChild(separator);

                groups.forEach(function (group) {
                    var opt = document.createElement("option");
                    opt.value = "group:" + String(group.id);
                    opt.textContent = group.name;
                    els.librarySelect.appendChild(opt);
                });
            }
        });
    }

    // ========== Search ==========

    function initSearch() {
        // Search on Enter
        els.searchInput.addEventListener("keydown", function (e) {
            if (e.key === "Enter") {
                performSearch();
            }
        });

        // Search button
        els.btnSearch.addEventListener("click", performSearch);

        // Auto-load items when collection changes (if auto-display is enabled)
        els.librarySelect.addEventListener("change", function () {
            if (SettingsManager.getAutoDisplayItems()) {
                loadAllItems();
            }
        });

        // Filter results as user types (if auto-display is enabled)
        els.searchInput.addEventListener("input", function () {
            if (SettingsManager.getAutoDisplayItems()) {
                filterDisplayedResults(els.searchInput.value.trim());
            }
        });

        // Load more
        els.btnLoadMore.addEventListener("click", loadMore);

        // Scroll-based load more
        document.getElementById("resultsSection").addEventListener("scroll", function (e) {
            var target = e.target;
            if (target.scrollTop + target.clientHeight >= target.scrollHeight - 20) {
                if (lastSearchResult && lastSearchResult.next) {
                    loadMore();
                }
            }
        });
    }

    function performSearch() {
        var query = els.searchInput.value.trim();
        // In auto-display mode, an empty search reloads all items
        if (!query && !SettingsManager.getAutoDisplayItems()) return;
        if (currentState !== "main") return;

        var selectedLib = els.librarySelect.value;

        // Clear results
        els.resultsList.innerHTML = "";
        els.noResults.classList.add("hidden");
        els.loadMoreContainer.classList.add("hidden");
        lastSearchResult = null;
        lastGroupResults = [];

        var promises = [];

        if (selectedLib === "my_library") {
            promises.push(
                ZoteroConnector.searchItems(query || null).then(function (res) {
                    return displayResults(res, false);
                })
            );
        } else if (selectedLib.indexOf("collection:") === 0) {
            // Search in specific collection
            var collKey = selectedLib.substring("collection:".length);
            promises.push(
                ZoteroConnector.searchCollectionItems(query || null, collKey).then(function (res) {
                    return displayResults(res, false);
                })
            );
        } else if (selectedLib.indexOf("group:") === 0) {
            // Search in specific group
            var groupId = selectedLib.substring("group:".length);
            promises.push(
                ZoteroConnector.searchGroupItems(query || null, groupId).then(function (res) {
                    return displayResults(res, true);
                })
            );
        } else {
            // Legacy: treat as numeric group ID for backwards compatibility
            console.warn("ZoteroPlus: Unrecognized library selector value '" + selectedLib + "', treating as group ID. Use 'group:' prefix instead.");
            promises.push(
                ZoteroConnector.searchGroupItems(query || null, selectedLib).then(function (res) {
                    return displayResults(res, true);
                })
            );
        }

        lastSearch.text = query;

        Promise.allSettled(promises).then(function (results) {
            var totalShown = 0;
            results.forEach(function (r) {
                if (r.status === "fulfilled") totalShown += r.value;
            });
            if (totalShown === 0) {
                els.noResults.classList.remove("hidden");
            }
        }).catch(function (err) {
            showError(err.message || "Search failed");
        });
    }

    /**
     * Load all items for the currently selected collection (no search query).
     * Used when auto-display is enabled.
     */
    function loadAllItems() {
        els.searchInput.value = "";
        performSearch();
    }

    /**
     * Client-side filter of currently displayed result items by query text.
     * Hides/shows items already in the DOM without re-fetching from the API.
     */
    function filterDisplayedResults(query) {
        var items = els.resultsList.querySelectorAll(".result-item");
        var lowerQuery = query.toLowerCase();
        var visibleCount = 0;

        for (var i = 0; i < items.length; i++) {
            var item = items[i];
            var text = item.dataset.searchText || "";

            if (!lowerQuery || text.indexOf(lowerQuery) !== -1) {
                item.style.display = "";
                visibleCount++;
            } else {
                item.style.display = "none";
            }
        }

        // Only show "no results" when there's an active filter with no matches
        if (lowerQuery && items.length > 0 && visibleCount === 0) {
            els.noResults.classList.remove("hidden");
        } else {
            els.noResults.classList.add("hidden");
        }
    }

    /**
     * Item types that should be filtered out from search results.
     * These are child/attachment items that cannot be properly cited.
     * Prevents the Zotero plugin showing both item and its PDF file
     */
    var EXCLUDED_ITEM_TYPES = [
        "attachment", "note", "annotation"
    ];

    function _isExcludedItemType(item) {
        var itemType = item.type || item.itemType || "";
        return EXCLUDED_ITEM_TYPES.indexOf(itemType) !== -1;
    }

    function displayResults(res, isGroup) {
        if (!res || !res.items || !res.items.length) {
            return 0;
        }

        // Store for pagination
        if (isGroup) {
            lastGroupResults.push(res);
        } else {
            lastSearchResult = res;
        }

        // Fill in user/group IDs and filter out non-citable items (PDFs, attachments, notes)
        var citableItems = [];
        res.items.forEach(function (item) {
            if (isGroup) {
                item.groupID = res.id;
            } else {
                item.userID = res.id;
            }

            // Normalize item ID from URI format
            if (item.id && typeof item.id === "string") {
                var slashIdx = item.id.lastIndexOf("/");
                if (item.id.indexOf("http") === 0 && slashIdx > 0) {
                    if (!item.uris) item.uris = [];
                    item.uris.push(item.id);
                    item.id = item.id.substring(slashIdx + 1);
                }
            }

            // Filter out PDFs, attachments, notes, and annotations
            if (!_isExcludedItemType(item)) {
                citableItems.push(item);
            }
        });

        // Render only citable items
        citableItems.forEach(function (item) {
            var el = createResultElement(item);
            els.resultsList.appendChild(el);
        });

        // Show load more if available
        if (res.next) {
            els.loadMoreContainer.classList.remove("hidden");
        }

        return citableItems.length;
    }

    function createResultElement(item) {
        var div = document.createElement("div");
        div.className = "result-item";
        div.dataset.itemId = item.id;

        // Check if already selected
        if (selectedItems[item.id]) {
            div.classList.add("selected");
        }

        // Extract display info
        var title = item.title || item["title-short"] || item.shortTitle || "[Untitled]";
        var authors = "";
        if (item.author && Array.isArray(item.author)) {
            authors = item.author.map(function (a) {
                return a.family ? (a.family + (a.given ? ", " + a.given.charAt(0) + "." : "")) : (a.literal || "");
            }).join("; ");
        } else if (item.creators && Array.isArray(item.creators)) {
            authors = item.creators.map(function (c) {
                return c.lastName ? (c.lastName + (c.firstName ? ", " + c.firstName.charAt(0) + "." : "")) : (c.name || "");
            }).join("; ");
        }
        var year = "";
        if (item.issued && item.issued["date-parts"] && item.issued["date-parts"][0]) {
            year = item.issued["date-parts"][0][0] || "";
        } else if (item.date) {
            year = String(item.date).substring(0, 4);
        }

        var checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = !!selectedItems[item.id];
        // Prevent native checkbox toggle — all state is managed by toggleSelection
        checkbox.style.pointerEvents = "none";

        var info = document.createElement("div");
        info.className = "result-info";

        var titleEl = document.createElement("div");
        titleEl.className = "result-title";
        titleEl.textContent = title;

        var authorsEl = document.createElement("div");
        authorsEl.className = "result-authors";
        authorsEl.textContent = authors;

        if (year) {
            var yearEl = document.createElement("span");
            yearEl.className = "result-year";
            yearEl.textContent = " (" + year + ")";
            authorsEl.appendChild(yearEl);
        }

        info.appendChild(titleEl);
        info.appendChild(authorsEl);
        div.appendChild(checkbox);
        div.appendChild(info);

        // Cache searchable text for client-side filtering
        div.dataset.searchText = (title + " " + authors + " " + year).toLowerCase();

        div.addEventListener("click", function () {
            toggleSelection(item, div, checkbox);
        });

        return div;
    }

    function toggleSelection(item, divEl, checkboxEl) {
        if (selectedItems[item.id]) {
            delete selectedItems[item.id];
            divEl.classList.remove("selected");
            checkboxEl.checked = false;
        } else {
            selectedItems[item.id] = item;
            divEl.classList.add("selected");
            checkboxEl.checked = true;
        }
        updateSelectedDisplay();
        updateInsertButton();
    }

    /**
     * Locator types matching CSL/Zotero specification.
     * Used in the locator type dropdown for citations.
     */
    var LOCATOR_TYPES = [
        { value: "page", label: "Page" },
        { value: "chapter", label: "Chapter" },
        { value: "section", label: "Section" },
        { value: "paragraph", label: "Paragraph" },
        { value: "line", label: "Line" },
        { value: "verse", label: "Verse" },
        { value: "volume", label: "Volume" },
        { value: "issue", label: "Issue" },
        { value: "column", label: "Column" },
        { value: "figure", label: "Figure" },
        { value: "table", label: "Table" },
        { value: "folio", label: "Folio" },
        { value: "note", label: "Note" },
        { value: "opus", label: "Opus" },
        { value: "part", label: "Part" },
        { value: "book", label: "Book" },
        { value: "title", label: "Title" },
        { value: "sub-verbo", label: "Sub Verbo" },
        { value: "appendix", label: "Appendix" },
        { value: "article", label: "Article" },
        { value: "rule", label: "Rule" }
    ];

    function updateSelectedDisplay() {
        els.selectedList.innerHTML = "";
        var keys = Object.keys(selectedItems);
        els.selectedCount.textContent = keys.length;

        keys.forEach(function (id) {
            var item = selectedItems[id];
            var div = document.createElement("div");
            div.className = "selected-item";

            var headerRow = document.createElement("div");
            headerRow.className = "selected-item-header";

            var text = document.createElement("span");
            text.className = "selected-item-text";
            text.textContent = item.title || item["title-short"] || item.shortTitle || id;

            var controls = document.createElement("div");
            controls.className = "selected-item-controls";

            var expandBtn = document.createElement("span");
            expandBtn.className = "selected-item-expand material-icons-outlined";
            expandBtn.textContent = "expand_more";
            expandBtn.title = "Citation options";

            var remove = document.createElement("span");
            remove.className = "selected-item-remove";
            remove.textContent = "×";
            remove.addEventListener("click", function (e) {
                e.stopPropagation();
                delete selectedItems[id];
                updateSelectedDisplay();
                updateInsertButton();
                // Uncheck in results list
                var escapedId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id;
                var resultEl = els.resultsList.querySelector('[data-item-id="' + escapedId + '"]');
                if (resultEl) {
                    resultEl.classList.remove("selected");
                    var cb = resultEl.querySelector('input[type="checkbox"]');
                    if (cb) cb.checked = false;
                }
            });

            controls.appendChild(expandBtn);
            controls.appendChild(remove);
            headerRow.appendChild(text);
            headerRow.appendChild(controls);

            // Expandable citation options panel
            var optionsPanel = document.createElement("div");
            optionsPanel.className = "citation-options hidden";

            // Locator type + value row
            var locatorRow = document.createElement("div");
            locatorRow.className = "citation-option-row";

            var locatorSelect = document.createElement("select");
            locatorSelect.className = "form-select citation-select";
            LOCATOR_TYPES.forEach(function (lt) {
                var opt = document.createElement("option");
                opt.value = lt.value;
                opt.textContent = lt.label;
                if (lt.value === (item.label || "page")) opt.selected = true;
                locatorSelect.appendChild(opt);
            });
            locatorSelect.addEventListener("change", function () {
                item.label = locatorSelect.value;
            });

            var locatorInput = document.createElement("input");
            locatorInput.type = "text";
            locatorInput.className = "form-input citation-input";
            locatorInput.placeholder = "e.g. 42-45";
            locatorInput.value = item.locator || "";
            locatorInput.addEventListener("input", function () {
                var val = locatorInput.value.trim();
                if (val) {
                    item.locator = val;
                } else {
                    delete item.locator;
                }
            });

            locatorRow.appendChild(locatorSelect);
            locatorRow.appendChild(locatorInput);

            // Prefix input
            var prefixRow = document.createElement("div");
            prefixRow.className = "citation-option-row";
            var prefixInput = document.createElement("input");
            prefixInput.type = "text";
            prefixInput.className = "form-input citation-input-full";
            prefixInput.placeholder = "Prefix (e.g. see )";
            prefixInput.value = item.prefix || "";
            prefixInput.addEventListener("input", function () {
                if (prefixInput.value) {
                    item.prefix = prefixInput.value;
                } else {
                    delete item.prefix;
                }
            });
            prefixRow.appendChild(prefixInput);

            // Suffix input
            var suffixRow = document.createElement("div");
            suffixRow.className = "citation-option-row";
            var suffixInput = document.createElement("input");
            suffixInput.type = "text";
            suffixInput.className = "form-input citation-input-full";
            suffixInput.placeholder = "Suffix (e.g. , emphasis added)";
            suffixInput.value = item.suffix || "";
            suffixInput.addEventListener("input", function () {
                if (suffixInput.value) {
                    item.suffix = suffixInput.value;
                } else {
                    delete item.suffix;
                }
            });
            suffixRow.appendChild(suffixInput);

            // Suppress author checkbox
            var suppressRow = document.createElement("div");
            suppressRow.className = "citation-option-row";
            var suppressLabel = document.createElement("label");
            suppressLabel.className = "checkbox-label citation-checkbox";
            var suppressCb = document.createElement("input");
            suppressCb.type = "checkbox";
            suppressCb.checked = !!item["suppress-author"];
            suppressCb.addEventListener("change", function () {
                if (suppressCb.checked) {
                    item["suppress-author"] = true;
                } else {
                    delete item["suppress-author"];
                }
            });
            var suppressText = document.createElement("span");
            suppressText.textContent = "Omit Author";
            suppressLabel.appendChild(suppressCb);
            suppressLabel.appendChild(suppressText);
            suppressRow.appendChild(suppressLabel);

            optionsPanel.appendChild(locatorRow);
            optionsPanel.appendChild(prefixRow);
            optionsPanel.appendChild(suffixRow);
            optionsPanel.appendChild(suppressRow);

            // Toggle expand/collapse
            expandBtn.addEventListener("click", function (e) {
                e.stopPropagation();
                var isHidden = optionsPanel.classList.contains("hidden");
                optionsPanel.classList.toggle("hidden");
                expandBtn.textContent = isHidden ? "expand_less" : "expand_more";
            });

            div.appendChild(headerRow);
            div.appendChild(optionsPanel);
            els.selectedList.appendChild(div);
        });
    }

    function updateInsertButton() {
        var count = Object.keys(selectedItems).length;
        els.btnInsertCitation.disabled = count === 0 || isOperationInProgress;
        if (count > 1) {
            els.btnInsertCitation.querySelector("span").textContent = "Insert " + count + " Citations";
        } else {
            els.btnInsertCitation.querySelector("span").textContent = "Insert Citation";
        }
    }

    function loadMore() {
        if (lastSearchResult && lastSearchResult.next) {
            lastSearchResult.next().then(function (res) {
                lastSearchResult = res;
                displayResults(res, false);
            });
        }
        lastGroupResults.forEach(function (gr) {
            if (gr.next) {
                gr.next().then(function (res) {
                    displayResults(res, true);
                });
            }
        });
    }

    // ========== Toolbar Actions ==========

    function initToolbar() {
        // Add/Edit Citation - if document has citations, offer to edit; otherwise focus search
        els.btnAddCitation.addEventListener("click", function () {
            if (isOperationInProgress) return;
            // Check for existing citation fields to edit
            CitationManager.getDocumentCitationFields().then(function (docFields) {
                if (docFields.length > 0) {
                    showEditCitationDialog(docFields);
                } else {
                    els.searchInput.focus();
                    els.searchInput.select();
                }
            }).catch(function () {
                els.searchInput.focus();
                els.searchInput.select();
            });
        });

        // Add Note - insert citation as footnote
        els.btnAddNote.addEventListener("click", function () {
            if (isOperationInProgress) return;
            var items = getSelectedItemsArray();
            if (!items.length) {
                showError("Select items to insert as a note");
                return;
            }
            doOperation("Inserting note...", function () {
                return CitationManager.updateCslItems(false, false).then(function () {
                    return CitationManager.insertNote(items);
                }).then(function (keys) {
                    clearSelection(keys);
                    // Pass skipBibUpdate=true to avoid cursor jumping to bibliography
                    return CitationManager.updateCslItems(true, false, true);
                });
            });
        });

        // Add/Edit Bibliography
        els.btnAddBibliography.addEventListener("click", function () {
            if (isOperationInProgress) return;
            doOperation("Inserting bibliography...", function () {
                return CitationManager.updateCslItems(true, true);
            });
        });

        // Refresh
        els.btnRefresh.addEventListener("click", function () {
            if (isOperationInProgress) return;
            doOperation("Refreshing...", function () {
                return CitationManager.updateCslItems(true, false);
            });
        });

        // Document Preferences
        els.btnSetDocPrefs.addEventListener("click", function () {
            showState("settings");
        });

        // Unlink Citations
        els.btnUnlinkCitations.addEventListener("click", function () {
            if (isOperationInProgress) return;
            showConfirmDialog(
                "Unlink Citations",
                "This will convert all Zotero citations to plain text. This action cannot be undone. Continue?",
                function () {
                    doOperation("Unlinking citations...", function () {
                        return CitationManager.saveAsText();
                    });
                }
            );
        });
    }

    // ========== Action Buttons ==========

    function initActionButtons() {
        // Insert Citation
        els.btnInsertCitation.addEventListener("click", function () {
            if (isOperationInProgress) return;
            var items = getSelectedItemsArray();
            if (!items.length) return;

            doOperation("Inserting citation...", function () {
                return CitationManager.updateCslItems(false, false).then(function () {
                    return CitationManager.insertCitations(items);
                }).then(function (keys) {
                    clearSelection(keys);
                    // Pass skipBibUpdate=true to avoid cursor jumping to bibliography
                    return CitationManager.updateCslItems(true, false, true);
                });
            });
        });

        // Insert Bibliography
        els.btnInsertBibliography.addEventListener("click", function () {
            if (isOperationInProgress) return;
            doOperation("Inserting bibliography...", function () {
                return CitationManager.updateCslItems(true, true);
            });
        });

        // Refresh
        els.btnRefreshAll.addEventListener("click", function () {
            if (isOperationInProgress) return;
            doOperation("Refreshing...", function () {
                return CitationManager.updateCslItems(true, false);
            });
        });

        // Save as text
        els.btnSaveAsText.addEventListener("click", function () {
            if (isOperationInProgress) return;
            showConfirmDialog(
                "Unlink Citations",
                "This will convert all Zotero citations to plain text. This action cannot be undone. Continue?",
                function () {
                    doOperation("Unlinking...", function () {
                        return CitationManager.saveAsText();
                    });
                }
            );
        });

        // Footer links
        els.btnReconfigure.addEventListener("click", function (e) {
            e.preventDefault();
            ZoteroConnector.clearSettings();
            showState("login");
        });

        els.btnSettings.addEventListener("click", function (e) {
            e.preventDefault();
            showState("settings");
        });

        // Error close
        els.errorClose.addEventListener("click", function () {
            showError(null);
        });
    }

    function getSelectedItemsArray() {
        return Object.keys(selectedItems).map(function (id) {
            return selectedItems[id];
        });
    }

    function clearSelection(keys) {
        if (keys) {
            keys.forEach(function (key) {
                delete selectedItems[key];
            });
        } else {
            selectedItems = {};
        }
        updateSelectedDisplay();
        updateInsertButton();

        // Sync the visual state of all result list items
        var resultItems = els.resultsList.querySelectorAll(".result-item");
        resultItems.forEach(function (el) {
            var itemId = el.dataset.itemId;
            var cb = el.querySelector('input[type="checkbox"]');
            if (selectedItems[itemId]) {
                el.classList.add("selected");
                if (cb) cb.checked = true;
            } else {
                el.classList.remove("selected");
                if (cb) cb.checked = false;
            }
        });
    }

    function doOperation(message, fn) {
        setOperationInProgress(true);
        showLoader(message);

        fn().catch(function (err) {
            console.error("ZoteroPlus: Operation failed", err);
            var msg = "Operation failed";
            if (typeof err === "string") msg = err;
            else if (err && err.message) msg = err.message;
            showError(msg);
        }).finally(function () {
            setOperationInProgress(false);
            hideLoader();
        });
    }

    // ========== Settings UI ==========

    function initSettings() {
        els.btnBackFromSettings.addEventListener("click", function () {
            showState("main");
        });

        // Style filter
        els.styleFilterInput.addEventListener("input", function () {
            var filter = els.styleFilterInput.value.toLowerCase().trim();
            var options = els.styleSelect.options;
            var firstVisible = null;
            for (var i = 0; i < options.length; i++) {
                var matches = !filter || options[i].textContent.toLowerCase().indexOf(filter) !== -1;
                options[i].style.display = matches ? "" : "none";
                if (matches && !firstVisible) firstVisible = options[i];
            }
            // Auto-select first visible if current selection is hidden
            if (els.styleSelect.selectedOptions.length &&
                els.styleSelect.selectedOptions[0].style.display === "none" && firstVisible) {
                firstVisible.selected = true;
            }
        });

        // Upload custom CSL
        els.cslFileInput.addEventListener("change", function (e) {
            var file = e.target.files[0];
            if (!file) return;

            var reader = new FileReader();
            reader.onload = function (ev) {
                var xml = ev.target.result;
                var result = SettingsManager.addCustomStyle(file.name, xml);
                populateStyleSelector();
                els.styleSelect.value = result.id;
                showError("Style '" + result.title + "' added successfully");
            };
            reader.readAsText(file);
        });

        els.btnUploadStyle.addEventListener("click", function () {
            els.cslFileInput.click();
        });

        // Save settings
        els.btnSaveSettings.addEventListener("click", function () {
            var styleId = els.styleSelect.value;
            var language = els.languageSelect.value;
            var notesStyle = document.querySelector('input[name="notesStyle"]:checked').value;
            var autoDisplay = els.autoDisplayItems.checked;

            showLoader("Applying settings...");

            // Save preferences
            SettingsManager.setLastUsedStyleId(styleId);
            SettingsManager.setLastUsedLanguage(language);
            SettingsManager.setNotesStyleValue(notesStyle);
            SettingsManager.setAutoDisplayItems(autoDisplay);

            // Load the selected style if not cached
            SettingsManager.loadStyle(styleId).then(function () {
                return SettingsManager.loadLocale(language);
            }).then(function () {
                // Determine style format from style metadata
                var styles = SettingsManager.getStyles();
                var styleInfo = styles.find(function (s) { return s.id === styleId; });
                var styleFormat = (styleInfo && styleInfo.format) || "author-date";

                // Update citation manager
                CitationManager.setNotesStyle(notesStyle === "inline" ? null : notesStyle);
                if (styleFormat === "note" || notesStyle === "footnotes" || notesStyle === "endnotes") {
                    CitationManager.setStyleFormat("note");
                } else {
                    CitationManager.setStyleFormat(styleFormat);
                }

                // Refresh all citations with new settings
                return CitationManager.updateCslItems(true, false);
            }).then(function () {
                hideLoader();
                showState("main");
            }).catch(function (err) {
                hideLoader();
                showError("Failed to apply settings: " + (err.message || err));
                showState("main");
            });
        });
    }

    function populateSettingsUI() {
        populateStyleSelector();
        populateLanguageSelector();
        populateNotesStyleRadios();
        els.autoDisplayItems.checked = SettingsManager.getAutoDisplayItems();
    }

    function populateStyleSelector() {
        els.styleSelect.innerHTML = "";
        var styles = SettingsManager.getStyles();
        var lastUsed = SettingsManager.getLastUsedStyleId();

        styles.forEach(function (style) {
            var opt = document.createElement("option");
            opt.value = style.id;
            opt.textContent = style.title;
            if (style.id === lastUsed) opt.selected = true;
            els.styleSelect.appendChild(opt);
        });
    }

    function populateLanguageSelector() {
        els.languageSelect.innerHTML = "";
        var languages = SettingsManager.getAvailableLanguages();
        var lastUsed = SettingsManager.getLastUsedLanguage();

        languages.forEach(function (lang) {
            var opt = document.createElement("option");
            opt.value = lang.code;
            opt.textContent = lang.name;
            if (lang.code === lastUsed) opt.selected = true;
            els.languageSelect.appendChild(opt);
        });
    }

    function populateNotesStyleRadios() {
        var current = SettingsManager.getNotesStyle();
        var radios = document.querySelectorAll('input[name="notesStyle"]');
        radios.forEach(function (radio) {
            radio.checked = radio.value === current;
        });
    }

    // ========== Edit Citation Dialog ==========

    /**
     * Show a dialog listing all citation fields in the document.
     * The user can remove individual items from citation clusters,
     * or delete entire citation fields. On save, the document and
     * bibliography are updated to reflect removals.
     */
    function showEditCitationDialog(docFields) {
        var overlay = document.createElement("div");
        overlay.className = "confirm-overlay";

        var dialog = document.createElement("div");
        dialog.className = "confirm-dialog edit-citation-dialog";

        var titleEl = document.createElement("div");
        titleEl.className = "confirm-title";
        titleEl.textContent = "Edit Citations";

        var helpText = document.createElement("div");
        helpText.className = "confirm-message";
        helpText.textContent = "Uncheck items to remove them from the document. Click Save to apply changes and update the bibliography.";

        var listEl = document.createElement("div");
        listEl.className = "edit-citation-list";
        listEl.style.maxHeight = "300px";
        listEl.style.overflowY = "auto";
        listEl.style.margin = "8px 0";

        // Track modifications: fieldId -> array of remaining items
        var modifications = {};

        docFields.forEach(function (df) {
            var fieldGroup = document.createElement("div");
            fieldGroup.style.marginBottom = "8px";
            fieldGroup.style.paddingBottom = "8px";
            fieldGroup.style.borderBottom = "1px solid #e0e0e0";

            var fieldLabel = document.createElement("div");
            fieldLabel.style.fontSize = "10px";
            fieldLabel.style.color = "#999";
            fieldLabel.style.marginBottom = "4px";
            fieldLabel.textContent = df.content.substring(0, 60) + (df.content.length > 60 ? "..." : "");
            fieldGroup.appendChild(fieldLabel);

            modifications[df.fieldId] = df.citationItems.slice();

            df.citationItems.forEach(function (item) {
                var row = document.createElement("label");
                row.style.display = "flex";
                row.style.alignItems = "center";
                row.style.gap = "6px";
                row.style.padding = "4px 0";
                row.style.cursor = "pointer";
                row.style.fontSize = "12px";

                var cb = document.createElement("input");
                cb.type = "checkbox";
                cb.checked = true;

                var text = document.createElement("span");
                var itemTitle = "";
                if (item.itemData && item.itemData.title) {
                    itemTitle = item.itemData.title;
                } else if (item.title) {
                    itemTitle = item.title;
                } else {
                    itemTitle = item.id || "[Unknown]";
                }
                text.textContent = itemTitle;

                cb.addEventListener("change", function () {
                    if (cb.checked) {
                        // Re-add item
                        if (modifications[df.fieldId].indexOf(item) === -1) {
                            modifications[df.fieldId].push(item);
                        }
                    } else {
                        // Remove item
                        modifications[df.fieldId] = modifications[df.fieldId].filter(function (i) {
                            return i !== item;
                        });
                    }
                });

                row.appendChild(cb);
                row.appendChild(text);
                fieldGroup.appendChild(row);
            });

            listEl.appendChild(fieldGroup);
        });

        var buttons = document.createElement("div");
        buttons.className = "confirm-buttons";

        var cancelBtn = document.createElement("button");
        cancelBtn.className = "btn btn-secondary";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", function () {
            document.body.removeChild(overlay);
        });

        var addNewBtn = document.createElement("button");
        addNewBtn.className = "btn btn-secondary";
        addNewBtn.textContent = "Add New";
        addNewBtn.addEventListener("click", function () {
            document.body.removeChild(overlay);
            els.searchInput.focus();
            els.searchInput.select();
        });

        var saveBtn = document.createElement("button");
        saveBtn.className = "btn btn-primary";
        saveBtn.textContent = "Save";
        saveBtn.addEventListener("click", function () {
            document.body.removeChild(overlay);

            // Find which fields have been modified
            var hasChanges = false;
            var editPromises = [];

            Object.keys(modifications).forEach(function (fieldId) {
                var df = docFields.find(function (d) { return d.fieldId === fieldId; });
                if (!df) return;

                var origCount = df.citationItems.length;
                var newCount = modifications[fieldId].length;

                if (newCount !== origCount) {
                    hasChanges = true;
                    editPromises.push(
                        CitationManager.editCitationField(fieldId, modifications[fieldId])
                    );
                }
            });

            if (!hasChanges) return;

            doOperation("Updating citations...", function () {
                return Promise.all(editPromises).then(function () {
                    return CitationManager.updateCslItems(true, false);
                });
            });
        });

        buttons.appendChild(cancelBtn);
        buttons.appendChild(addNewBtn);
        buttons.appendChild(saveBtn);
        dialog.appendChild(titleEl);
        dialog.appendChild(helpText);
        dialog.appendChild(listEl);
        dialog.appendChild(buttons);
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);
    }

    // ========== Confirm Dialog ==========

    function showConfirmDialog(title, message, onConfirm) {
        var overlay = document.createElement("div");
        overlay.className = "confirm-overlay";

        var dialog = document.createElement("div");
        dialog.className = "confirm-dialog";

        var titleEl = document.createElement("div");
        titleEl.className = "confirm-title";
        titleEl.textContent = title;

        var msgEl = document.createElement("div");
        msgEl.className = "confirm-message";
        msgEl.textContent = message;

        var buttons = document.createElement("div");
        buttons.className = "confirm-buttons";

        var cancelBtn = document.createElement("button");
        cancelBtn.className = "btn btn-secondary";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", function () {
            document.body.removeChild(overlay);
        });

        var confirmBtn = document.createElement("button");
        confirmBtn.className = "btn btn-primary";
        confirmBtn.textContent = "Continue";
        confirmBtn.addEventListener("click", function () {
            document.body.removeChild(overlay);
            onConfirm();
        });

        buttons.appendChild(cancelBtn);
        buttons.appendChild(confirmBtn);
        dialog.appendChild(titleEl);
        dialog.appendChild(msgEl);
        dialog.appendChild(buttons);
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);
    }

    // ========== Theme Support ==========

    function fixThemeDefaults(theme) {
        if (!theme["background-toolbar"]) theme["background-toolbar"] = "#f7f7f7";
        if (!theme["text-normal"]) theme["text-normal"] = "rgb(51, 51, 51)";
        if (!theme["text-secondary"]) theme["text-secondary"] = "#848484";
        if (!theme["text-tertiary"]) theme["text-tertiary"] = "#bdbdbd";
        if (!theme["text-inverse"]) theme["text-inverse"] = "white";
        if (!theme["highlight-button-hover"]) theme["highlight-button-hover"] = "#e0e0e0";
        if (!theme["highlight-button-pressed"]) theme["highlight-button-pressed"] = "#cbcbcb";
        if (!theme["background-normal"]) theme["background-normal"] = "white";
        if (!theme["border-regular-control"]) theme["border-regular-control"] = "#c0c0c0";
        if (!theme["border-control-focus"]) theme["border-control-focus"] = "#848484";
        if (!theme["background-toolbar-additional"]) theme["background-toolbar-additional"] = "#efefef";
        return theme;
    }

    function initTheme() {
        window.Asc.plugin.onThemeChanged = function (theme) {
            window.Asc.plugin.onThemeChangedBase(theme);
            fixThemeDefaults(theme);

            var rules = "";

            // Links
            rules += ".link, .link:visited, .link:hover { color: " + theme["text-normal"] + " !important; }\n";

            // Loader
            rules += ".loader-overlay { background: " + theme["background-normal"] + "; }\n";
            rules += ".loader-text { color: " + theme["text-secondary"] + "; }\n";
            rules += ".loader-spinner { border-color: " + theme["border-regular-control"] + "; border-top-color: #CC2936; }\n";

            // Toolbar
            rules += ".toolbar { background: " + theme["background-toolbar"] + "; border-bottom-color: " + theme["border-regular-control"] + "; }\n";
            rules += ".toolbar-btn:hover { background: " + theme["highlight-button-hover"] + "; border-color: " + theme["border-regular-control"] + "; }\n";
            rules += ".toolbar-separator { background: " + theme["border-regular-control"] + "; }\n";

            // Forms
            rules += ".form-input, .form-select { background: " + theme["background-normal"] + "; border-color: " + theme["border-regular-control"] + "; color: " + theme["text-normal"] + "; }\n";
            rules += ".form-select option { background: " + theme["background-normal"] + "; color: " + theme["text-normal"] + "; }\n";
            rules += ".form-input:focus, .form-select:focus { border-color: " + theme["border-control-focus"] + "; }\n";
            rules += ".form-input::placeholder { color: " + theme["text-tertiary"] + "; }\n";
            rules += ".form-group label { color: " + theme["text-normal"] + "; }\n";

            // Results
            rules += ".results-section { border-color: " + theme["border-regular-control"] + "; }\n";
            rules += ".result-item { border-bottom-color: " + theme["highlight-button-hover"] + "; }\n";
            rules += ".result-item:hover { background: " + theme["highlight-button-hover"] + "; }\n";
            rules += ".result-item.selected { background: " + theme["highlight-button-pressed"] + "; }\n";
            rules += ".result-title { color: " + theme["text-normal"] + "; }\n";
            rules += ".result-authors { color: " + theme["text-secondary"] + "; }\n";
            rules += ".result-year { color: " + theme["text-tertiary"] + "; }\n";
            rules += ".no-results { color: " + theme["text-tertiary"] + "; }\n";

            // Selected items
            rules += ".selected-header { color: " + theme["text-normal"] + "; }\n";
            rules += ".selected-item { background: " + theme["background-toolbar"] + "; color: " + theme["text-normal"] + "; }\n";
            rules += ".selected-item-expand { color: " + theme["text-secondary"] + "; }\n";
            rules += ".selected-item-expand:hover { color: " + theme["text-normal"] + "; }\n";
            rules += ".citation-options { border-top: 1px solid " + theme["border-regular-control"] + "; }\n";
            rules += ".citation-select { background: " + theme["background-normal"] + "; border-color: " + theme["border-regular-control"] + "; color: " + theme["text-normal"] + "; }\n";
            rules += ".citation-input, .citation-input-full { background: " + theme["background-normal"] + "; border-color: " + theme["border-regular-control"] + "; color: " + theme["text-normal"] + "; }\n";
            rules += ".citation-checkbox { color: " + theme["text-normal"] + "; }\n";

            // Buttons
            rules += ".btn-secondary { border-color: " + theme["border-regular-control"] + "; color: " + theme["text-normal"] + "; }\n";
            rules += ".btn-secondary:hover:not(:disabled) { background: " + theme["highlight-button-hover"] + "; }\n";
            rules += ".btn-text { color: " + theme["text-secondary"] + "; }\n";
            rules += ".btn-icon:hover { background: " + theme["highlight-button-hover"] + "; }\n";

            // Login state
            rules += ".state-header { border-bottom-color: " + theme["border-regular-control"] + "; }\n";
            rules += ".state-header h2 { color: " + theme["text-normal"] + "; }\n";
            rules += ".connection-status { background: " + theme["background-toolbar"] + "; color: " + theme["text-normal"] + "; }\n";
            rules += ".login-mode-tabs { border-color: " + theme["border-regular-control"] + "; }\n";
            rules += ".tab-btn { color: " + theme["text-normal"] + "; }\n";
            rules += ".tab-btn.active { color: " + theme["text-inverse"] + "; }\n";
            rules += ".tab-btn:not(.active):hover { background: " + theme["highlight-button-hover"] + "; }\n";
            rules += ".mode-description { color: " + theme["text-secondary"] + "; }\n";

            // Settings
            rules += ".settings-header { border-bottom-color: " + theme["border-regular-control"] + "; }\n";
            rules += ".settings-header h3 { color: " + theme["text-normal"] + "; }\n";
            rules += ".radio-label, .checkbox-label { color: " + theme["text-normal"] + "; }\n";
            rules += ".form-hint { color: " + theme["text-secondary"] + "; }\n";

            // Footer
            rules += ".main-footer { border-top-color: " + theme["border-regular-control"] + "; }\n";
            rules += ".separator { color: " + theme["text-tertiary"] + "; }\n";

            // Confirm dialog
            rules += ".confirm-dialog { background: " + theme["background-normal"] + "; }\n";
            rules += ".confirm-message { color: " + theme["text-secondary"] + "; }\n";
            rules += ".confirm-title { color: " + theme["text-normal"] + "; }\n";

            // Scrollbar
            rules += "::-webkit-scrollbar-thumb { background: " + theme["highlight-button-pressed"] + "; }\n";
            rules += "::-webkit-scrollbar-thumb:hover { background: " + theme["text-tertiary"] + "; }\n";

            var styleTheme = document.getElementById("pluginThemeStyles");
            if (!styleTheme) {
                styleTheme = document.createElement("style");
                styleTheme.id = "pluginThemeStyles";
                document.head.appendChild(styleTheme);
            }
            styleTheme.innerHTML = rules;

            // Apply theme class
            var themeType = theme.type || "light";
            document.body.classList.remove("theme-dark", "theme-light");
            document.body.classList.add("theme-" + themeType);
        };
    }

    // ========== i18n ==========

    function applyTranslations() {
        var elements = document.getElementsByClassName("i18n");
        for (var i = 0; i < elements.length; i++) {
            var el = elements[i];
            if (!(el instanceof HTMLElement)) continue;

            ["placeholder", "title"].forEach(function (attr) {
                if (el.hasAttribute(attr)) {
                    var val = el.getAttribute(attr);
                    if (val && window.Asc.plugin.tr) {
                        el.setAttribute(attr, window.Asc.plugin.tr(val));
                    }
                }
            });

            if (el.innerText && window.Asc.plugin.tr) {
                var translated = window.Asc.plugin.tr(el.innerText.trim());
                if (translated) el.innerText = translated;
            }
        }
    }

    // ========== Plugin Initialization ==========

    function startPlugin() {
        initElements();
        initTheme();
        initSearch();
        initToolbar();
        initActionButtons();
        initSettings();
        initLogin();
    }

    function registerPluginHandlers() {
        window.Asc.plugin.init = function () {
            startPlugin();
            window.Asc.plugin.onTranslate = applyTranslations;
        };

        window.Asc.plugin.button = function (id) {
            if (id === -1) {
                window.Asc.plugin.executeCommand("close", "");
            }
        };
    }

    // Wait for the OnlyOffice plugin API to be available
    if (window.Asc && window.Asc.plugin) {
        registerPluginHandlers();
    } else {
        // SDK not loaded yet — wait and retry
        var _sdkRetryCount = 0;
        var _sdkRetryInterval = 100;
        var _sdkMaxRetries = Math.floor(5000 / _sdkRetryInterval);
        var _sdkCheckInterval = setInterval(function () {
            _sdkRetryCount++;
            if (window.Asc && window.Asc.plugin) {
                clearInterval(_sdkCheckInterval);
                registerPluginHandlers();
            } else if (_sdkRetryCount >= _sdkMaxRetries) {
                clearInterval(_sdkCheckInterval);
                // SDK never loaded — show error to user
                var loader = document.getElementById("loader");
                if (loader) {
                    var text = loader.querySelector(".loader-text");
                    if (text) {
                        text.textContent = "Failed to load OnlyOffice plugin SDK. Please reinstall the plugin.";
                    }
                }
                console.error("ZoteroPlus: OnlyOffice plugin SDK (window.Asc.plugin) not available.");
            }
        }, _sdkRetryInterval);
    }

})();
