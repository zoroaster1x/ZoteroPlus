/**
 * ZoteroPlus - Settings Manager
 *
 * Manages citation styles (CSL), locales, and document preferences.
 * Handles loading of CSL styles catalog, locale XML files, and user preferences.
 */

// eslint-disable-next-line no-var
var SettingsManager = (function () {
    "use strict";

    var STORAGE_KEYS = {
        STYLE_ID: "zoteroplus_styleId",
        LANGUAGE: "zoteroplus_language",
        NOTES_STYLE: "zoteroplus_notesStyle",
        CUSTOM_STYLES: "zoteroplus_customStyles",
        AUTO_DISPLAY_ITEMS: "zoteroplus_autoDisplayItems"
    };

    // ========== Styles Manager ==========

    var _styles = [];           // Array of { id, title, hasBibliography }
    var _cachedStyles = {};     // id -> CSL XML string
    var _lastUsedStyleId = null;
    var _customStyles = [];     // Array of { id, title, xml }

    // ========== Locales Manager ==========

    var _locales = {};          // lang code -> XML string
    var _lastUsedLanguage = "en-US";
    var _availableLanguages = [];

    // ========== Notes Style ==========

    var _notesStyle = "inline"; // "inline", "footnotes", "endnotes"

    // ========== Auto Display Items ==========

    var _autoDisplayItems = true; // true = show all items on collection select, false = require search

    // ========== Initialization ==========

    // CDN base for fetching CSL styles from Zotero's GitHub repository
    var ZOTERO_STYLES_CDN = "https://raw.githubusercontent.com/citation-style-language/styles/master/";

    /**
     * Load the styles catalog (styles.json)
     * All styles from the catalog are available; CSL XML is fetched on demand
     * from local files first, then from Zotero's GitHub CDN as fallback.
     */
    function loadStylesCatalog() {
        return _loadJSON("resources/csl/styles.json").then(function (data) {
            if (Array.isArray(data)) {
                // Include all non-dependent styles from the catalog
                _styles = data.filter(function (s) {
                    return !s.dependent;
                }).map(function (s) {
                    var cats = s.categories || {};
                    return {
                        id: s.id || s.name,
                        title: s.title || s.name || s.id,
                        hasBibliography: s.hasBibliography !== false,
                        categories: cats,
                        format: (cats && cats.format) || "author-date"
                    };
                });

                // Sort by title
                _styles.sort(function (a, b) {
                    return a.title.localeCompare(b.title);
                });
            }

            if (!_styles.length) {
                _styles = _getDefaultStyles();
            }

            // Load custom styles from localStorage
            _loadCustomStyles();

            return _styles;
        }).catch(function (err) {
            console.warn("ZoteroPlus: Failed to load styles catalog", err);
            _styles = _getDefaultStyles();
            _loadCustomStyles();
            return _styles;
        });
    }

    function _getDefaultStyles() {
        return [
            { id: "apa", title: "American Psychological Association 7th edition", hasBibliography: true, categories: {}, format: "author-date" },
            { id: "chicago-author-date-17th-edition", title: "Chicago Manual of Style 17th edition (author-date)", hasBibliography: true, categories: {}, format: "author-date" },
            { id: "ieee", title: "IEEE", hasBibliography: true, categories: {}, format: "numeric" },
            { id: "harvard-cite-them-right", title: "Cite Them Right 12th edition - Harvard", hasBibliography: true, categories: {}, format: "author-date" },
            { id: "harvard-cite-them-right-11th-edition", title: "Cite Them Right 11th edition - Harvard", hasBibliography: true, categories: {}, format: "author-date" },
            { id: "harvard-cite-them-right-10th-edition", title: "Cite Them Right 10th edition - Harvard", hasBibliography: true, categories: {}, format: "author-date" },
            { id: "modern-language-association-8th-edition", title: "Modern Language Association 8th edition", hasBibliography: true, categories: {}, format: "author-date" },
            { id: "nature", title: "Nature", hasBibliography: true, categories: {}, format: "numeric" },
            { id: "american-medical-association", title: "American Medical Association", hasBibliography: true, categories: {}, format: "numeric" },
            { id: "american-political-science-association", title: "American Political Science Association", hasBibliography: true, categories: {}, format: "author-date" },
            { id: "american-sociological-association", title: "American Sociological Association", hasBibliography: true, categories: {}, format: "author-date" }
        ];
    }

    /**
     * Load available locale files list
     */
    function loadLocalesList() {
        // Common languages available in Zotero
        _availableLanguages = [
            { code: "en-US", name: "English (US)" },
            { code: "en-GB", name: "English (UK)" },
            { code: "de-DE", name: "Deutsch" },
            { code: "fr-FR", name: "Français" },
            { code: "es-ES", name: "Español" },
            { code: "it-IT", name: "Italiano" },
            { code: "pt-BR", name: "Português (Brasil)" },
            { code: "pt-PT", name: "Português" },
            { code: "ru-RU", name: "Русский" },
            { code: "zh-CN", name: "中文 (简体)" },
            { code: "zh-TW", name: "中文 (繁體)" },
            { code: "ja-JP", name: "日本語" },
            { code: "ko-KR", name: "한국어" },
            { code: "ar", name: "العربية" },
            { code: "nl-NL", name: "Nederlands" },
            { code: "pl-PL", name: "Polski" },
            { code: "sv-SE", name: "Svenska" },
            { code: "da-DK", name: "Dansk" },
            { code: "nb-NO", name: "Norsk (bokmål)" },
            { code: "fi-FI", name: "Suomi" },
            { code: "cs-CZ", name: "Čeština" },
            { code: "tr-TR", name: "Türkçe" },
            { code: "hu-HU", name: "Magyar" },
            { code: "el-GR", name: "Ελληνικά" },
            { code: "he-IL", name: "עברית" },
            { code: "ro-RO", name: "Română" },
            { code: "uk-UA", name: "Українська" },
            { code: "bg-BG", name: "Български" },
            { code: "ca-AD", name: "Català" },
            { code: "hr-HR", name: "Hrvatski" },
            { code: "sk-SK", name: "Slovenčina" },
            { code: "sl-SI", name: "Slovenščina" },
            { code: "th-TH", name: "ไทย" },
            { code: "vi-VN", name: "Tiếng Việt" }
        ];

        return Promise.resolve(_availableLanguages);
    }

    /**
     * Load a specific locale XML file
     */
    function loadLocale(langCode) {
        if (_locales[langCode]) {
            return Promise.resolve(_locales[langCode]);
        }

        // Try different file name patterns
        var patterns = [
            "resources/csl/locales/locales-" + langCode + ".xml",
            "resources/csl/locales/locales-" + langCode.split("-")[0] + ".xml"
        ];

        function tryNext(idx) {
            if (idx >= patterns.length) {
                // Return default en-US if not found
                if (langCode !== "en-US" && _locales["en-US"]) {
                    return Promise.resolve(_locales["en-US"]);
                }
                return Promise.resolve(null);
            }

            return _loadXML(patterns[idx]).then(function (xml) {
                if (xml) {
                    _locales[langCode] = xml;
                    return xml;
                }
                return tryNext(idx + 1);
            }).catch(function () {
                return tryNext(idx + 1);
            });
        }

        return tryNext(0);
    }

    /**
     * Load a CSL style XML file
     * Tries local file first, then fetches from Zotero's GitHub CDN
     */
    function loadStyle(styleId) {
        if (_cachedStyles[styleId]) {
            return Promise.resolve(_cachedStyles[styleId]);
        }

        // Check custom styles
        var custom = _customStyles.find(function (s) { return s.id === styleId; });
        if (custom) {
            _cachedStyles[styleId] = custom.xml;
            return Promise.resolve(custom.xml);
        }

        // Try local file first
        var localPath = "resources/csl/styles/" + styleId + ".csl";
        return _loadText(localPath).then(function (xml) {
            if (xml) {
                _cachedStyles[styleId] = xml;
            }
            return xml;
        }).catch(function () {
            // Not found locally — try fetching from CDN
            console.log("ZoteroPlus: Style not local, fetching from CDN:", styleId);
            var cdnUrl = ZOTERO_STYLES_CDN + styleId + ".csl";
            return fetch(cdnUrl).then(function (r) {
                if (!r.ok) throw new Error(r.status + " " + r.statusText);
                return r.text();
            }).then(function (xml) {
                if (xml) {
                    _cachedStyles[styleId] = xml;
                }
                return xml;
            }).catch(function (err) {
                console.warn("ZoteroPlus: Style not found locally or on CDN:", styleId, err);
                return null;
            });
        });
    }

    // ========== Settings Accessors ==========

    function getStyles() {
        return _styles.concat(_customStyles.map(function (s) {
            return { id: s.id, title: s.title, hasBibliography: true, categories: [], format: "author-date" };
        }));
    }

    function getLastUsedStyleId() {
        if (!_lastUsedStyleId && _styles.length) {
            _lastUsedStyleId = _styles[0].id;
        }
        return _lastUsedStyleId;
    }

    function setLastUsedStyleId(id) {
        _lastUsedStyleId = id;
        try { localStorage.setItem(STORAGE_KEYS.STYLE_ID, id); } catch (e) { /* ignore */ }
    }

    function getCachedStyle(styleId) {
        return _cachedStyles[styleId] || null;
    }

    function doesStyleHaveBibliography() {
        var style = _styles.find(function (s) { return s.id === _lastUsedStyleId; });
        return style ? style.hasBibliography !== false : true;
    }

    function getAvailableLanguages() {
        return _availableLanguages;
    }

    function getLastUsedLanguage() {
        return _lastUsedLanguage;
    }

    function setLastUsedLanguage(lang) {
        _lastUsedLanguage = lang;
        try { localStorage.setItem(STORAGE_KEYS.LANGUAGE, lang); } catch (e) { /* ignore */ }
    }

    function getNotesStyle() {
        return _notesStyle;
    }

    function setNotesStyleValue(style) {
        _notesStyle = style;
        try { localStorage.setItem(STORAGE_KEYS.NOTES_STYLE, style); } catch (e) { /* ignore */ }
    }

    // ========== Locales Manager Interface ==========
    // (For compatibility with CitationManager)

    var localesManager = {
        getLocale: function (langCode) {
            return _locales[langCode || _lastUsedLanguage] || _locales["en-US"] || null;
        },
        getLastUsedLanguage: function () {
            return _lastUsedLanguage;
        }
    };

    var stylesManager = {
        getCachedStyle: getCachedStyle,
        getLastUsedStyleId: getLastUsedStyleId,
        doesStyleHaveBibliography: doesStyleHaveBibliography
    };

    function getLocalesManager() { return localesManager; }
    function getStylesManager() { return stylesManager; }

    // ========== Custom Style Upload ==========

    function addCustomStyle(name, xmlContent) {
        var id = "custom_" + name.replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();
        var title = name;

        // Try to extract title from CSL XML
        var titleMatch = xmlContent.match(/<title>(.*?)<\/title>/);
        if (titleMatch) {
            title = titleMatch[1];
        }

        _customStyles.push({ id: id, title: title, xml: xmlContent });
        _cachedStyles[id] = xmlContent;
        _saveCustomStyles();

        return { id: id, title: title };
    }

    function _saveCustomStyles() {
        try {
            var data = _customStyles.map(function (s) {
                return { id: s.id, title: s.title, xml: s.xml };
            });
            localStorage.setItem(STORAGE_KEYS.CUSTOM_STYLES, JSON.stringify(data));
        } catch (e) { /* ignore */ }
    }

    function _loadCustomStyles() {
        try {
            var data = localStorage.getItem(STORAGE_KEYS.CUSTOM_STYLES);
            if (data) {
                _customStyles = JSON.parse(data);
                _customStyles.forEach(function (s) {
                    _cachedStyles[s.id] = s.xml;
                });
            }
        } catch (e) { /* ignore */ }
    }

    // ========== Persistence ==========

    function loadSavedPreferences() {
        try {
            var styleId = localStorage.getItem(STORAGE_KEYS.STYLE_ID);
            var language = localStorage.getItem(STORAGE_KEYS.LANGUAGE);
            var notesStyle = localStorage.getItem(STORAGE_KEYS.NOTES_STYLE);

            var autoDisplay = localStorage.getItem(STORAGE_KEYS.AUTO_DISPLAY_ITEMS);

            if (styleId) _lastUsedStyleId = styleId;
            if (language) _lastUsedLanguage = language;
            if (notesStyle) _notesStyle = notesStyle;
            if (autoDisplay !== null) _autoDisplayItems = autoDisplay === "true";
        } catch (e) { /* ignore */ }
    }

    /**
     * Initialize everything: load styles catalog, locale, and saved preferences
     */
    function init() {
        loadSavedPreferences();

        return Promise.all([
            loadStylesCatalog(),
            loadLocalesList(),
            loadLocale("en-US"),
            loadLocale(_lastUsedLanguage)
        ]).then(function () {
            // Load the last used style
            var styleId = getLastUsedStyleId();
            if (styleId) {
                return loadStyle(styleId);
            }
        }).then(function () {
            // Initialize citation manager with our managers
            CitationManager.setLocalesManager(localesManager);
            CitationManager.setStylesManager(stylesManager);

            // Determine style format from the style's metadata (categories.format)
            // This fixes Issue #497: footnotes not preserved after restart
            var styleFormat = "author-date";
            var styleId = getLastUsedStyleId();
            if (styleId) {
                var styleInfo = _styles.find(function (s) { return s.id === styleId; });
                if (styleInfo && styleInfo.format) {
                    styleFormat = styleInfo.format;
                }
            }

            // If the CSL style is a "note" format, use the user's chosen notes style.
            // If the user selected footnotes/endnotes, also set format to "note".
            if (styleFormat === "note" || _notesStyle === "footnotes" || _notesStyle === "endnotes") {
                CitationManager.setStyleFormat("note");
                CitationManager.setNotesStyle(_notesStyle === "inline" ? null : _notesStyle);
            } else {
                CitationManager.setNotesStyle(_notesStyle === "inline" ? null : _notesStyle);
                CitationManager.setStyleFormat(
                    _notesStyle === "footnotes" || _notesStyle === "endnotes" ? "note" : styleFormat
                );
            }
        });
    }

    // ========== File Loading Helpers ==========

    function _loadJSON(path) {
        return fetch(path).then(function (r) {
            if (!r.ok) throw new Error(r.status + " " + r.statusText);
            return r.json();
        });
    }

    function _loadXML(path) {
        return fetch(path).then(function (r) {
            if (!r.ok) throw new Error(r.status + " " + r.statusText);
            return r.text();
        });
    }

    function _loadText(path) {
        return fetch(path).then(function (r) {
            if (!r.ok) throw new Error(r.status + " " + r.statusText);
            return r.text();
        });
    }

    return {
        init: init,
        loadStylesCatalog: loadStylesCatalog,
        loadLocalesList: loadLocalesList,
        loadLocale: loadLocale,
        loadStyle: loadStyle,
        getStyles: getStyles,
        getLastUsedStyleId: getLastUsedStyleId,
        setLastUsedStyleId: setLastUsedStyleId,
        getCachedStyle: getCachedStyle,
        doesStyleHaveBibliography: doesStyleHaveBibliography,
        getAvailableLanguages: getAvailableLanguages,
        getLastUsedLanguage: getLastUsedLanguage,
        setLastUsedLanguage: setLastUsedLanguage,
        getNotesStyle: getNotesStyle,
        setNotesStyleValue: setNotesStyleValue,
        getLocalesManager: getLocalesManager,
        getStylesManager: getStylesManager,
        addCustomStyle: addCustomStyle,
        loadSavedPreferences: loadSavedPreferences,
        getAutoDisplayItems: function () { return _autoDisplayItems; },
        setAutoDisplayItems: function (value) {
            _autoDisplayItems = !!value;
            try { localStorage.setItem(STORAGE_KEYS.AUTO_DISPLAY_ITEMS, String(_autoDisplayItems)); } catch (e) { /* ignore */ }
        }
    };
})();
