const API = (() => {
  const BASE = "/api";

  function token() { return Store.get("token"); }

  async function req(method, path, body, isForm = false) {
    const headers = {};
    if (token()) headers["Authorization"] = `Bearer ${token()}`;
    if (!isForm) headers["Content-Type"] = "application/json";

    const opts = { method, headers };
    if (body) opts.body = isForm ? body : JSON.stringify(body);

    try {
      const res = await fetch(BASE + path, opts);
      if (res.status === 204) return null;
      const data = await res.json();
      if (!res.ok) {
        let msg = "Error en servidor";
        if (data.detail) {
          if (typeof data.detail === "string") {
            msg = data.detail;
          } else if (Array.isArray(data.detail) && data.detail.length > 0) {
            msg = data.detail.map(e => {
              const field = e.loc?.slice(1).join(" → ") || "";
              return field ? `${field}: ${e.msg}` : e.msg;
            }).join(" | ");
          }
        }
        throw new Error(msg);
      }
      return data;
    } catch (err) {
      if (err.message === "Failed to fetch") throw new Error("__OFFLINE__");
      throw err;
    }
  }

  // GET con cache automático en IndexedDB
  async function cachedGet(cacheKey, path) {
    try {
      const data = await req("GET", path);
      await DB.saveCache(cacheKey, data);
      return data;
    } catch (err) {
      if (err.message === "__OFFLINE__") {
        const cached = await DB.getCache(cacheKey);
        if (cached !== undefined) return cached;
        throw new Error("Sin conexión y sin datos en caché");
      }
      throw err;
    }
  }

  // POST/PUT/DELETE: encola en IndexedDB si offline. Retorna __opId para adjuntar foto.
  async function queuedWrite(method, path, body) {
    if (!navigator.onLine) {
      const opId = await DB.queueOp({ method, path, body, ts: Date.now() });
      return { __queued: true, __opId: opId };
    }
    try {
      return await req(method, path, body);
    } catch (err) {
      if (err.message === "__OFFLINE__") {
        const opId = await DB.queueOp({ method, path, body, ts: Date.now() });
        return { __queued: true, __opId: opId };
      }
      throw err;
    }
  }

  // Lee un File como base64 para guardar en IndexedDB
  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload  = (e) => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  return {
    _fileToBase64: fileToBase64,

    // Auth
    login:          (email, password) => req("POST", "/auth/login", { email, password }),
    me:             () => req("GET", "/auth/me"),
    changePassword: (current_password, new_password) => req("PUT", "/auth/change-password", { current_password, new_password }),

    // Account — con cache offline
    initAccount:    (saldo_inicial) => req("POST", "/account/init", { saldo_inicial }),
    updateSaldo:    (saldo_inicial) => req("PUT",  "/account/saldo", { saldo_inicial }),
    getAccount:     () => cachedGet("account", "/account"),
    addMovement:    (data) => queuedWrite("POST", "/account/movements", data),
    updateMovement: (id, data) => queuedWrite("PUT", `/account/movements/${id}`, data),
    deleteMovement: (id) => queuedWrite("DELETE", `/account/movements/${id}`, null),
    uploadFotoMovement: (id, file) => {
      const fd = new FormData(); fd.append("foto", file);
      return req("POST", `/account/movements/${id}/foto`, fd, true);
    },
    listFotosMovement: (id) => req("GET", `/account/movements/${id}/fotos`),
    addFotoMovement:   (id, file) => { const fd = new FormData(); fd.append("foto", file); return req("POST", `/account/movements/${id}/fotos/add`, fd, true); },
    deleteFotoMovement:(id, fid) => req("DELETE", `/account/movements/${id}/fotos/${fid}`),

    // Viático selects — con cache
    selectClients:     () => cachedGet("select_clients", "/viaticos/select/clients"),
    selectProjects:    (clientId) => cachedGet(`select_projects_${clientId||0}`, `/viaticos/select/projects${clientId ? `?client_id=${clientId}` : ""}`),
    selectActionTypes: () => cachedGet("select_actions", "/viaticos/select/action-types"),

    // Viáticos — con cache offline
    createViatico:         (data) => req("POST", "/viaticos", data),
    getActiveViatico:      () => cachedGet("viatico_active", "/viaticos/active"),
    listViaticos:          () => cachedGet("viaticos_list", "/viaticos"),
    editViatico:           (data) => req("PUT",  "/viaticos/active/edit", data),
    addAdicional:          (data) => req("POST", "/viaticos/active/adicional", data),
    closeViatico:          (data) => req("POST", "/viaticos/active/close", data),
    addViaticoMovement:    (data) => queuedWrite("POST", "/viaticos/active/movements", data),
    updateViaticoMovement: (id, data) => queuedWrite("PUT", `/viaticos/movements/${id}`, data),
    deleteViaticoMovement: (id) => queuedWrite("DELETE", `/viaticos/movements/${id}`, null),
    uploadFotoViatico: (id, file) => {
      const fd = new FormData(); fd.append("foto", file);
      return req("POST", `/viaticos/movements/${id}/foto`, fd, true);
    },
    listFotosViatico:   (id) => req("GET", `/viaticos/movements/${id}/fotos`),
    addFotoViatico:     (id, file) => { const fd = new FormData(); fd.append("foto", file); return req("POST", `/viaticos/movements/${id}/fotos/add`, fd, true); },
    deleteFotoViatico:  (id, fid) => req("DELETE", `/viaticos/movements/${id}/fotos/${fid}`),

    // Reportes viatico
    pdfUrl:    (id) => `${BASE}/reports/${id}/pdf`,
    excelUrl:  (id) => `${BASE}/reports/${id}/excel`,
    // Reportes CC
    accountPdfUrl:   () => `${BASE}/reports/cc/pdf`,
    accountExcelUrl: () => `${BASE}/reports/cc/excel`,

    // Admin
    getStats:         () => req("GET", "/admin/stats"),
    exportAllExcel:   () => `/api/admin/export/excel`,
    listAllViaticos:  (status) => req("GET", `/admin/viaticos${status ? `?status_filter=${status}` : ""}`),
    deleteViatico:    (id) => req("DELETE", `/admin/viaticos/${id}`),
    deleteAccountMovementsByPeriod: (userId, fi, ff) =>
      req("DELETE", `/admin/account-movements/period?user_id=${userId}&fecha_inicio=${encodeURIComponent(fi)}&fecha_fin=${encodeURIComponent(ff)}`),
    resetData:        (confirm, userId) => req("POST", "/admin/reset-data", { confirm, user_id: userId || null }),
    listUsers:        () => req("GET",  "/admin/users"),
    createUser:       (data) => req("POST", "/admin/users", data),
    updateUser:       (id, data) => req("PUT", `/admin/users/${id}`, data),
    listClients:      () => req("GET",  "/admin/clients"),
    createClient:     (data) => req("POST", "/admin/clients", data),
    updateClient:     (id, data) => req("PUT", `/admin/clients/${id}`, data),
    listProjects:     (clientId) => req("GET", `/admin/projects${clientId ? `?client_id=${clientId}` : ""}`),
    createProject:    (data) => req("POST", "/admin/projects", data),
    updateProject:    (id, data) => req("PUT", `/admin/projects/${id}`, data),
    listActionTypes:  () => req("GET",  "/admin/action-types"),
    createActionType: (data) => req("POST", "/admin/action-types", data),
    updateActionType: (id, data) => req("PUT", `/admin/action-types/${id}`, data),
  };
})();
