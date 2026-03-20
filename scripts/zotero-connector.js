/**
 * ZoteroPlus - Zotero Connector
 * 
 * Handles communication with Zotero desktop app (local HTTP API on port 23119)
 * and the Zotero web API (api.zotero.org). Ported from LibreOffice Zotero plugin's
 * communication layer with OnlyOffice-compatible API calls.
 */

// eslint-disable-next-line no-var
var ZoteroConnector = (function () {
    "use strict";

    var ZOTERO_LOCAL_URL = "http://127.0.0.1:23119/api/";
    var ZOTERO_REST_URL = "https://api.zotero.org/";
    var ZOTERO_API_VERSION = "3";
    var USER_AGENT = "AscDesktopEditor";

    // Detect if running inside OnlyOffice Desktop Editor
    var _isDesktopVersion = (function () {
        if (window.navigator && window.navigator.userAgent
            .toLowerCase().indexOf("ascdesktopeditor") < 0)
            return false;
        if (window.location && window.location.protocol === "file:")
            return true;
        var src = window.document.currentScript
            ? window.document.currentScript.getAttribute("src") : "";
        if (src && src.indexOf("file:///") === 0) return true;
        return false;
    })();

    var STORAGE_KEYS = {
        USER_ID: "zoteroplus_userId",
        API_KEY: "zoteroplus_apiKey",
        MODE: "zoteroplus_mode"
    };

    var API_PATHS = {
        USERS: "users",
        GROUPS: "groups",
        ITEMS: "items",
        KEYS: "keys"
    };

    /** @type {string|null} */
    var _apiKey = null;
    /** @type {number} */
    var _userId = 0;
    /** @type {Array<{id: number, name: string}>} */
    var _userGroups = [];
    /** @type {boolean} */
    var _isOnline = false;
    /** @type {boolean} */
    var _isLocalAvailable = false;
    /** @type {boolean} */
    var _isOnlineAvailable = false;
    /** @type {function|null} */
    var _onStatusChange = null;
    /** @type {number|null} */
    var _checkerInterval = null;

    // ========== Internal Helpers ==========

    function _getBaseUrl() {
        return _isOnline ? ZOTERO_REST_URL : ZOTERO_LOCAL_URL;
    }

    /**
     * Build a URL with query parameters
     */
    function _buildUrl(path, queryParams) {
        var url = new URL(path, _getBaseUrl());
        if (queryParams) {
            Object.keys(queryParams).forEach(function (key) {
                if (queryParams[key] !== undefined && queryParams[key] !== null) {
                    url.searchParams.append(key, String(queryParams[key]));
                }
            });
        }
        return url;
    }

    /**
     * Make GET request using fetch (online mode)
     */
    function _fetchOnline(url) {
        var headers = {
            "Zotero-API-Version": ZOTERO_API_VERSION
        };
        if (_apiKey) {
            headers["Zotero-API-Key"] = _apiKey;
        }

        return fetch(url.toString(), { headers: headers })
            .then(function (response) {
                if (!response.ok) {
                    throw new Error(response.status + " " + response.statusText);
                }
                return response;
            });
    }

    /**
     * Make GET request to local Zotero (desktop mode)
     * Uses OnlyOffice's AscSimpleRequest if available, otherwise fetch
     */
    function _fetchLocal(url) {
        // Use AscSimpleRequest in OnlyOffice desktop app
        if (_isDesktopVersion && window.AscSimpleRequest) {
            return new Promise(function (resolve, reject) {
                window.AscSimpleRequest.createRequest({
                    url: url.toString(),
                    method: "GET",
                    headers: {
                        "Zotero-API-Version": ZOTERO_API_VERSION,
                        "User-Agent": USER_AGENT
                    },
                    complete: function (response) {
                        var status = response.responseStatus || 200;
                        if (status >= 400 && status !== 403) {
                            reject(new Error("Local Zotero returned status " + status));
                            return;
                        }
                        resolve({
                            ok: status >= 200 && status < 400,
                            status: status,
                            json: function () {
                                return Promise.resolve(JSON.parse(response.responseText));
                            },
                            text: function () {
                                return Promise.resolve(response.responseText);
                            },
                            headers: {
                                get: function (name) {
                                    return response.headers ? response.headers[name] || null : null;
                                }
                            }
                        });
                    },
                    error: function (error) {
                        var code = error.statusCode;
                        // AscSimpleRequest uses -102 for connection refused / not found
                        if (code === -102) code = 404;
                        reject(new Error("Local Zotero connection failed: " + (error.message || "status " + code)));
                    }
                });
            });
        }

        // Fallback to regular fetch for local API
        return fetch(url.toString(), {
            headers: {
                "Zotero-API-Version": ZOTERO_API_VERSION
            }
        }).then(function (response) {
            if (!response.ok) {
                throw new Error(response.status + " " + response.statusText);
            }
            return response;
        });
    }

    /**
     * Universal request dispatcher
     */
    function _request(path, queryParams) {
        var url = _buildUrl(path, queryParams);
        return _isOnline ? _fetchOnline(url) : _fetchLocal(url);
    }

    /**
     * Parse Link header for pagination
     */
    function _parseLinkHeader(headerValue) {
        var links = {};
        if (!headerValue) return links;
        var regex = /<(.*?)>; rel="(.*?)"/g;
        var match;
        while ((match = regex.exec(headerValue.trim())) !== null) {
            links[match[2]] = match[1];
        }
        return links;
    }

    /**
     * Parse items response with pagination support
     */
    function _parseItemsResponse(responsePromise, id) {
        return responsePromise.then(function (response) {
            var linkHeader = response.headers.get("Link");
            return response.json().then(function (json) {
                var items = json;
                if (typeof json === "object" && json.items) {
                    items = json.items;
                }
                var result = { items: items, id: id };
                if (linkHeader) {
                    var links = _parseLinkHeader(linkHeader);
                    if (links.next) {
                        result.next = function () {
                            var nextUrl = new URL(links.next);
                            var nextPromise = _isOnline ? _fetchOnline(nextUrl) : _fetchLocal(nextUrl);
                            return _parseItemsResponse(nextPromise, id);
                        };
                    }
                }
                return result;
            });
        });
    }

    // ========== Status Checking ==========

    /**
     * Check if local Zotero is available
     */
    function checkLocalAvailability() {
        var url = ZOTERO_LOCAL_URL;

        // Use AscSimpleRequest in OnlyOffice desktop app
        if (_isDesktopVersion && window.AscSimpleRequest) {
            return new Promise(function (resolve) {
                window.AscSimpleRequest.createRequest({
                    url: url,
                    method: "GET",
                    headers: {
                        "Zotero-API-Version": ZOTERO_API_VERSION,
                        "User-Agent": USER_AGENT
                    },
                    complete: function (response) {
                        var status = response.responseStatus;
                        resolve(status === 200 || status === 403);
                    },
                    error: function () {
                        resolve(false);
                    }
                });
            });
        }

        // Fallback: try fetch with timeout
        var controller = new AbortController();
        var timeoutId = setTimeout(function () { controller.abort(); }, 3000);

        return fetch(url, {
            signal: controller.signal,
            headers: { "Zotero-API-Version": ZOTERO_API_VERSION }
        }).then(function (response) {
            clearTimeout(timeoutId);
            return response.status === 200 || response.status === 403;
        }).catch(function () {
            clearTimeout(timeoutId);
            return false;
        });
    }

    /**
     * Check if online Zotero API is available
     */
    function checkOnlineAvailability() {
        var controller = new AbortController();
        var timeoutId = setTimeout(function () { controller.abort(); }, 5000);

        return fetch(ZOTERO_REST_URL, {
            signal: controller.signal,
            headers: { "Zotero-API-Version": ZOTERO_API_VERSION }
        }).then(function (response) {
            clearTimeout(timeoutId);
            return response.ok;
        }).catch(function () {
            clearTimeout(timeoutId);
            return false;
        });
    }

    /**
     * Start periodic availability checking
     */
    function startStatusChecker(callback) {
        _onStatusChange = callback;

        function doCheck() {
            Promise.all([checkLocalAvailability(), checkOnlineAvailability()])
                .then(function (results) {
                    var localChanged = _isLocalAvailable !== results[0];
                    var onlineChanged = _isOnlineAvailable !== results[1];
                    _isLocalAvailable = results[0];
                    _isOnlineAvailable = results[1];
                    if ((localChanged || onlineChanged) && _onStatusChange) {
                        _onStatusChange({
                            local: _isLocalAvailable,
                            online: _isOnlineAvailable
                        });
                    }
                });
        }

        doCheck();
        _checkerInterval = setInterval(doCheck, 5000);
    }

    function stopStatusChecker() {
        if (_checkerInterval) {
            clearInterval(_checkerInterval);
            _checkerInterval = null;
        }
    }

    // ========== Public API ==========

    /**
     * Connect using local Zotero desktop app
     */
    function connectLocal() {
        return checkLocalAvailability().then(function (available) {
            if (!available) {
                throw new Error("Zotero is not running. Please start Zotero and try again.");
            }
            _isOnline = false;
            _isLocalAvailable = true;

            // For local mode, get user info from connector
            return _fetchLocal(new URL(ZOTERO_LOCAL_URL)).then(function (response) {
                return response.json();
            }).then(function () {
                // Local mode doesn't need userId for basic operations
                // We'll set userId = 0 for local-only usage
                _userId = 0;
                _saveSettings();
                return true;
            }).catch(function () {
                // Local API root may not return JSON; that's OK
                _userId = 0;
                _saveSettings();
                return true;
            });
        });
    }

    /**
     * Connect using Zotero API key (online mode)
     */
    function connectOnline(apiKey) {
        if (!apiKey || !apiKey.trim()) {
            return Promise.reject(new Error("API key is required"));
        }

        _apiKey = apiKey.trim();
        _isOnline = true;

        var path = API_PATHS.KEYS + "/" + _apiKey;
        return _fetchOnline(_buildUrl(path)).then(function (response) {
            return response.json();
        }).then(function (keyData) {
            _userId = keyData.userID;
            _saveSettings();
            return true;
        }).catch(function (err) {
            _apiKey = null;
            _isOnline = false;
            throw new Error("Invalid API key: " + err.message);
        });
    }

    /**
     * Search items in user library
     */
    function searchItems(query, itemKeys, format) {
        format = format || "csljson";
        var queryParams = { format: format };
        if (query) {
            queryParams.q = query;
        } else if (itemKeys && itemKeys.length) {
            queryParams.itemKey = itemKeys.join(",");
        }

        var path;
        if (_isOnline) {
            path = API_PATHS.USERS + "/" + _userId + "/" + API_PATHS.ITEMS;
        } else {
            path = API_PATHS.USERS + "/0/" + API_PATHS.ITEMS;
        }

        return _parseItemsResponse(_request(path, queryParams), _userId);
    }

    /**
     * Search items in a group library
     */
    function searchGroupItems(query, groupId, itemKeys, format) {
        format = format || "csljson";
        var queryParams = { format: format };
        if (query) {
            queryParams.q = query;
        } else if (itemKeys && itemKeys.length) {
            queryParams.itemKey = itemKeys.join(",");
        }

        var path = API_PATHS.GROUPS + "/" + groupId + "/" + API_PATHS.ITEMS;
        return _parseItemsResponse(_request(path, queryParams), groupId);
    }

    /**
     * Get user groups
     */
    function getUserGroups() {
        if (_userGroups.length > 0) {
            return Promise.resolve(_userGroups);
        }

        if (!_isOnline && !_userId) {
            // Local mode without user ID - try to get groups from local API
            var path = API_PATHS.USERS + "/0/groups";
            return _request(path).then(function (response) {
                return response.json();
            }).then(function (groups) {
                _userGroups = groups.map(function (g) {
                    return { id: g.id, name: g.data ? g.data.name : ("Group " + g.id) };
                });
                return _userGroups;
            }).catch(function () {
                return [];
            });
        }

        var path2 = API_PATHS.USERS + "/" + _userId + "/groups";
        return _request(path2).then(function (response) {
            return response.json();
        }).then(function (groups) {
            _userGroups = groups.map(function (g) {
                return { id: g.id, name: g.data ? g.data.name : ("Group " + g.id) };
            });
            return _userGroups;
        }).catch(function () {
            return [];
        });
    }

    /**
     * Get user collections (sub-libraries / folders within My Library)
     */
    function getUserCollections() {
        var path;
        if (_isOnline) {
            path = API_PATHS.USERS + "/" + _userId + "/collections";
        } else {
            path = API_PATHS.USERS + "/0/collections";
        }

        return _request(path).then(function (response) {
            return response.json();
        }).then(function (collections) {
            return collections.map(function (c) {
                var data = c.data || c;
                return {
                    key: data.key || c.key,
                    name: data.name || ("Collection " + (data.key || c.key)),
                    parentCollection: data.parentCollection || false
                };
            });
        }).catch(function () {
            return [];
        });
    }

    /**
     * Search items within a specific collection
     */
    function searchCollectionItems(query, collectionKey, format) {
        format = format || "csljson";
        var queryParams = { format: format };
        if (query) {
            queryParams.q = query;
        }

        var path;
        if (_isOnline) {
            path = API_PATHS.USERS + "/" + _userId + "/collections/" + collectionKey + "/" + API_PATHS.ITEMS;
        } else {
            path = API_PATHS.USERS + "/0/collections/" + collectionKey + "/" + API_PATHS.ITEMS;
        }

        return _parseItemsResponse(_request(path, queryParams), _userId);
    }

    /**
     * Get items by keys (for JSON format, used during citation insertion)
     */
    function getItemsByKeys(itemKeys, format) {
        return searchItems(null, itemKeys, format || "json");
    }

    /**
     * Get group items by keys
     */
    function getGroupItemsByKeys(groupId, itemKeys, format) {
        return searchGroupItems(null, groupId, itemKeys, format || "json");
    }

    // ========== Persistence ==========

    function _saveSettings() {
        try {
            localStorage.setItem(STORAGE_KEYS.USER_ID, String(_userId));
            if (_apiKey) localStorage.setItem(STORAGE_KEYS.API_KEY, _apiKey);
            localStorage.setItem(STORAGE_KEYS.MODE, _isOnline ? "online" : "local");
        } catch (e) {
            // localStorage may not be available
        }
    }

    function loadSavedSettings() {
        try {
            var userId = localStorage.getItem(STORAGE_KEYS.USER_ID);
            var apiKey = localStorage.getItem(STORAGE_KEYS.API_KEY);
            var mode = localStorage.getItem(STORAGE_KEYS.MODE);

            if (userId) {
                _userId = Number(userId);
                _apiKey = apiKey;
                _isOnline = mode === "online";
                return true;
            }
        } catch (e) {
            // localStorage may not be available
        }
        return false;
    }

    function clearSettings() {
        try {
            localStorage.removeItem(STORAGE_KEYS.USER_ID);
            localStorage.removeItem(STORAGE_KEYS.API_KEY);
            localStorage.removeItem(STORAGE_KEYS.MODE);
        } catch (e) {
            // ignore
        }
        _apiKey = null;
        _userId = 0;
        _userGroups = [];
        _isOnline = false;
    }

    // ========== Getters ==========

    function isOnline() { return _isOnline; }
    function isLocalAvailable() { return _isLocalAvailable; }
    function isOnlineAvailable() { return _isOnlineAvailable; }
    function getUserId() { return _userId; }

    return {
        connectLocal: connectLocal,
        connectOnline: connectOnline,
        searchItems: searchItems,
        searchGroupItems: searchGroupItems,
        searchCollectionItems: searchCollectionItems,
        getUserGroups: getUserGroups,
        getUserCollections: getUserCollections,
        getItemsByKeys: getItemsByKeys,
        getGroupItemsByKeys: getGroupItemsByKeys,
        checkLocalAvailability: checkLocalAvailability,
        checkOnlineAvailability: checkOnlineAvailability,
        startStatusChecker: startStatusChecker,
        stopStatusChecker: stopStatusChecker,
        loadSavedSettings: loadSavedSettings,
        clearSettings: clearSettings,
        isOnline: isOnline,
        isLocalAvailable: isLocalAvailable,
        isOnlineAvailable: isOnlineAvailable,
        getUserId: getUserId
    };
})();
