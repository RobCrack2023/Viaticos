const AccountPage = (() => {
  let _account    = null;
  let _showAll    = false;  // mostrar todo el historial o solo el período actual
  let _editId     = null;

  function render() {
    return `
      <div class="topbar">
        <button class="back-btn" onclick="App.navigate('dashboard')" aria-label="Volver">‹</button>
        <h1>Cuenta Corriente</h1>
        <button class="menu-btn" id="acc-add-btn" title="Agregar movimiento" aria-label="Agregar movimiento">${Icons.plus(20, 2.4)}</button>
      </div>
      <div class="content" id="acc-content">
        <div style="text-align:center;padding:40px;color:var(--muted)">Cargando...</div>
      </div>

      <!-- Modal movimiento -->
      <div class="modal-overlay" id="mv-modal">
        <div class="modal">
          <div class="modal-title">
            <span id="mv-modal-title">Nuevo movimiento</span>
            <button class="modal-close" onclick="AccountPage.closeModal()">✕</button>
          </div>
          <div class="form-group">
            <label>Tipo</label>
            <select id="mv-tipo" class="form-control">
              <option value="ingreso">📥 Ingreso / Depósito</option>
              <option value="giro">💵 Giro efectivo</option>
              <option value="compra">🛒 Compra / Pago</option>
            </select>
          </div>
          <div class="form-group">
            <label>Concepto</label>
            <input id="mv-concepto" type="text" class="form-control" placeholder="Descripción del movimiento">
          </div>
          <div class="form-group">
            <label>Monto ($)</label>
            <input id="mv-monto" type="number" class="form-control" placeholder="0" min="0" step="1">
          </div>
          <div class="form-group">
            <label>N° Boleta / Factura (opcional)</label>
            <input id="mv-numero-doc" type="text" class="form-control" placeholder="Ej: 001234">
          </div>
          <div class="form-group">
            <label>Fecha</label>
            <input id="mv-fecha" type="date" class="form-control">
          </div>
          <div class="form-group">
            <div style="display:flex;gap:12px;flex-wrap:wrap">
              <label class="foto-btn" for="mv-foto-input">${Icons.camera(17)} Tomar foto</label>
              <label class="foto-btn" for="mv-foto-gallery-input">${Icons.image(17)} Subir imagen</label>
            </div>
            <input id="mv-foto-input" type="file" accept="image/*" capture="environment" style="display:none">
            <input id="mv-foto-gallery-input" type="file" accept="image/*" style="display:none">
            <img id="mv-foto-preview" class="foto-preview" style="display:none">
          </div>
          <button class="btn btn-primary" id="mv-save-btn" onclick="AccountPage.saveMovement()">Guardar</button>
        </div>
      </div>

      <!-- Modal ajuste saldo -->
      <div class="modal-overlay" id="ajuste-modal">
        <div class="modal">
          <div class="modal-title">
            <span>Ajustar saldo base</span>
            <button class="modal-close" onclick="AccountPage.closeAjusteModal()">✕</button>
          </div>
          <p style="font-size:13px;color:var(--muted);margin-bottom:16px">
            El saldo base es el punto de partida del período actual. Al cerrar un viático vuelve a $0
            para comenzar uno nuevo. Úsalo también para reflejar cargos o diferencias con el extracto del banco.
          </p>
          <div class="form-group">
            <label>Nuevo saldo base ($)</label>
            <input id="ajuste-saldo" type="number" class="form-control" placeholder="0" min="0" step="1">
          </div>
          <div id="ajuste-preview" style="background:var(--bg);border-radius:8px;padding:12px;margin-bottom:14px;display:none">
            <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px">
              <span style="color:var(--muted)">Saldo base actual:</span>
              <span id="ajuste-prev-actual" style="font-weight:700"></span>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:13px">
              <span style="color:var(--muted)">Diferencia:</span>
              <span id="ajuste-prev-diff" style="font-weight:700"></span>
            </div>
          </div>
          <button class="btn btn-primary" id="ajuste-save-btn" onclick="AccountPage.saveAjuste()">Guardar nuevo saldo</button>
        </div>
      </div>`;
  }

  async function load() {
    _showAll = false; // siempre empezar mostrando solo el período actual
    try {
      _account = await API.getAccount().catch(() => null);
      if (!_account) { renderInit(); return; }
      renderContent();
    } catch (err) {
      document.getElementById("acc-content").innerHTML =
        `<div class="empty-state"><div class="icon">⚠️</div><p>${err.message}</p></div>`;
    }
  }

  function toggleHistory() {
    _showAll = !_showAll;
    renderContent();
  }

  function renderInit() {
    document.getElementById("acc-content").innerHTML = `
      <div class="card">
        <div class="card-title">Inicializar Cuenta Corriente</div>
        <p style="font-size:13px;color:var(--muted);margin-bottom:14px">Ingresa el saldo actual de tu cuenta corriente.</p>
        <div class="form-group">
          <label>Saldo inicial ($)</label>
          <input id="init-saldo" type="number" class="form-control" placeholder="0" min="0">
        </div>
        <button class="btn btn-primary" onclick="AccountPage.initAccount()">Inicializar</button>
      </div>`;
    document.getElementById("acc-add-btn").style.display = "none";
  }

  function renderContent() {
    const allMovs  = _account.movements || [];

    // El período actual lo define el servidor (periodo_inicio): parte con el viático
    // activo o, si no hay, en el cierre del último. Al cerrar un viático la cuenta
    // vuelve a $0 y lo anterior queda como historial (visible con "Ver historial").
    const periodStart = _account.periodo_inicio ? new Date(_account.periodo_inicio) : null;
    const movs = periodStart
      ? allMovs.filter(m => new Date(m.created_at) >= periodStart)   // resumen: solo el período
      : allMovs;
    const listMovs = _showAll ? allMovs : movs;                       // lista: período o historial
    const hidden   = allMovs.length - movs.length;                    // movimientos de períodos anteriores
    // Saldo = saldo base del período + movimientos del período (lo calcula el servidor)
    const saldoMostrado = _account.saldo_actual;
    let html = `
      <div class="hero-card" style="margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div>
            <div class="hc-label">Saldo Cuenta Corriente</div>
            <div class="hc-value">${CLP(saldoMostrado)}</div>
            <div class="hc-sub">Saldo base del período: ${CLP(_account.saldo_inicial)}</div>
          </div>
          <button onclick="AccountPage.openAjusteSaldo()"
            style="background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.35);color:white;border-radius:8px;padding:7px 12px;font-size:12px;font-weight:700;cursor:pointer;backdrop-filter:blur(4px)">
            Ajustar saldo
          </button>
        </div>
      </div>

      <!-- Resumen -->
      <div class="saldo-grid" style="grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:12px">
        ${['ingreso','giro','compra'].map(t => {
          const total = movs.filter(m => m.tipo === t).reduce((s, m) => s + m.monto, 0);
          const labels = {ingreso:'Ingresos',giro:'Giros',compra:'Compras'};
          const colors = {ingreso:'var(--success)',giro:'var(--warning)',compra:'var(--danger)'};
          return `<div class="card" style="padding:10px;margin:0">
            <div class="sc-label" style="font-size:10px">${labels[t]}</div>
            <div style="font-weight:700;font-size:13px;color:${colors[t]}">${CLP(total)}</div>
          </div>`;
        }).join('')}
      </div>

      <div class="section-header">
        <span class="section-title">Movimientos</span>
        <div style="display:flex;gap:6px">
          <button class="btn btn-outline btn-sm" style="gap:5px"
            onclick="App.downloadFile('/api/reports/cc/pdf','cuenta_corriente.pdf')" aria-label="Descargar PDF">${Icons.file(15)} PDF</button>
          <button class="btn btn-outline btn-sm" style="gap:5px"
            onclick="App.downloadFile('/api/reports/cc/excel','cuenta_corriente.xlsx')" aria-label="Descargar Excel">${Icons.sheet(15)} Excel</button>
        </div>
      </div>
      ${hidden > 0 && !_showAll ? `
      <div style="background:var(--primary-light);border:1px solid var(--primary-mid);border-radius:var(--radius-sm);padding:10px 14px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px">
        <div style="font-size:12px;color:var(--primary)">
          <strong>📅 Período actual</strong><br>
          <span style="color:var(--muted)">Desde ${fmtDate(_account.periodo_inicio)} · ${hidden} mov. de períodos anteriores ocultos</span>
        </div>
        <button class="btn btn-outline btn-sm" onclick="AccountPage.toggleHistory()">Ver historial</button>
      </div>` : _showAll && hidden > 0 ? `
      <div style="background:var(--warning-light);border:1px solid #FDE68A;border-radius:var(--radius-sm);padding:8px 14px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px">
        <span style="font-size:12px;color:var(--warning)">📋 Mostrando historial completo (${allMovs.length} movimientos). El saldo es solo del período actual.</span>
        <button class="btn btn-outline btn-sm" onclick="AccountPage.toggleHistory()">Solo período actual</button>
      </div>` : ''}
      <div style="display:flex;gap:8px;margin-bottom:12px">
        <input id="mv-search" type="search" class="form-control" placeholder="🔍 Buscar..."
          oninput="AccountPage.filterMovements()" style="flex:1">
        <select id="mv-filter-tipo" class="form-control" style="width:130px" onchange="AccountPage.filterMovements()">
          <option value="">Todos</option>
          <option value="ingreso">Ingresos</option>
          <option value="giro">Giros</option>
          <option value="compra">Compras</option>
        </select>
      </div>`;

    if (!listMovs.length) {
      html += `<div class="empty-state"><div class="icon">📭</div><p>Sin movimientos en este período</p></div>`;
    } else {
      html += `<div class="card" style="padding:8px 16px"><ul class="mv-list">`;
      for (const m of [...listMovs].reverse()) {
        const icons = { giro: '💵', compra: '🛒', ingreso: '📥' };
        const isPos = m.tipo === 'ingreso';
        const tipoLabel = { giro: 'Giro', compra: 'Compra', ingreso: 'Ingreso' }[m.tipo] || m.tipo;
        html += `<li class="mv-item" data-id="${m.id}" data-tipo="${m.tipo}" data-text="${escapeHtml((m.concepto+' '+(m.numero_doc||'')).toLowerCase())}">
          <div class="mv-icon ${m.tipo}">${icons[m.tipo]}</div>
          <div class="mv-info">
            <div class="mv-concepto wrap">${escapeHtml(m.concepto)}</div>
            <div class="mv-fecha">${fmtDate(m.fecha)} · ${tipoLabel}</div>
            <div class="mv-meta">
              ${m.numero_doc ? `<span class="chip">N° ${escapeHtml(m.numero_doc)}</span>` : ''}
              ${m.foto_path ? `<span class="chip chip-ok" title="Tiene comprobante">${Icons.paperclip(11)} Foto</span>` : ''}
              <label class="chip chip-btn" title="Tomar foto" aria-label="Tomar foto del comprobante">
                ${Icons.camera(15)}<input type="file" accept="image/*" capture="environment"
                  onchange="AccountPage.addFoto(${m.id},this)">
              </label>
              <label class="chip chip-btn" title="Subir imagen" aria-label="Subir imagen del comprobante">
                ${Icons.image(15)}<input type="file" accept="image/*"
                  onchange="AccountPage.addFoto(${m.id},this)">
              </label>
            </div>
          </div>
          <div class="mv-side">
            <div class="mv-monto ${isPos ? 'pos' : 'neg'}">${isPos ? '+' : '-'}${CLP(m.monto)}</div>
            <div class="mv-tools">
              <button class="icon-btn" onclick="AccountPage.editMovement(${m.id})" aria-label="Editar movimiento" title="Editar">${Icons.edit(18)}</button>
              <button class="icon-btn danger" onclick="AccountPage.deleteMovement(${m.id})" aria-label="Eliminar movimiento" title="Eliminar">${Icons.trash(18)}</button>
            </div>
          </div>
        </li>`;
      }
      html += `<li id="mv-empty" class="empty-state" style="display:none;padding:20px 0"><p>Sin resultados</p></li>
      </ul></div>`;
    }
    document.getElementById("acc-content").innerHTML = html;
    document.getElementById("acc-add-btn").style.display = "";
  }

  function openModal(mv = null) {
    _editId = mv ? mv.id : null;
    document.getElementById("mv-modal-title").textContent = mv ? "Editar movimiento" : "Nuevo movimiento";
    document.getElementById("mv-tipo").value = mv?.tipo || "ingreso";
    document.getElementById("mv-concepto").value = mv?.concepto || "";
    document.getElementById("mv-monto").value = mv?.monto || "";
    document.getElementById("mv-numero-doc").value = mv?.numero_doc || "";
    document.getElementById("mv-fecha").value = mv ? mv.fecha.substring(0, 10) : today();
    document.getElementById("mv-foto-preview").style.display = "none";
    document.getElementById("mv-modal").classList.add("open");
  }

  function closeModal() {
    document.getElementById("mv-modal").classList.remove("open");
    _editId = null;
  }

  async function saveMovement() {
    const tipo = document.getElementById("mv-tipo").value;
    const concepto = document.getElementById("mv-concepto").value.trim();
    const monto = parseFloat(document.getElementById("mv-monto").value);
    const fecha = document.getElementById("mv-fecha").value;
    if (!concepto || concepto.length < 2) return App.toast("Ingresa un concepto válido (mínimo 2 caracteres)");
    if (!monto || monto <= 0) return App.toast("Ingresa un monto válido mayor a 0");

    const btn = document.getElementById("mv-save-btn");
    btn.disabled = true;
    try {
      const numero_doc = document.getElementById("mv-numero-doc").value.trim() || null;
      const data = { tipo, concepto, monto, numero_doc, fecha: fecha ? fecha + "T12:00:00" : undefined };
      let mv;
      if (_editId) {
        mv = await API.updateMovement(_editId, data);
      } else {
        mv = await API.addMovement(data);
      }

      // Si quedó en cola offline — actualizar caché local y UI optimistamente
      if (mv?.__queued) {
        const cached = await DB.getCache("account") || _account;
        if (cached) {
          const fakeMv = { id: Date.now(), ...data, fecha: data.fecha || new Date().toISOString(), created_at: new Date().toISOString(), foto_path: null, __pending: true };
          cached.movements = [...(cached.movements || []), fakeMv];
          // Saldo = base + movimientos del período actual (igual que el servidor)
          const desde = cached.periodo_inicio ? new Date(cached.periodo_inicio) : null;
          cached.saldo_actual = cached.saldo_inicial + cached.movements
            .filter(m => !desde || new Date(m.created_at) >= desde)
            .reduce((s, m) => m.tipo === "ingreso" ? s + m.monto : s - m.monto, 0);
          await DB.saveCache("account", cached);
          _account = cached;
        }
        // Guardar foto en IndexedDB si la hay
        const fotoOffline = document.getElementById("mv-foto-input")?.files[0];
        if (fotoOffline && mv.__opId) {
          const b64 = await API._fileToBase64(fotoOffline);
          await DB.updateOp(mv.__opId, {
            photoData: b64,
            photoName: fotoOffline.name,
            photoPath: "/account/movements/{id}/foto",
          });
        }
        closeModal();
        renderContent();
        App.toast("⏳ Sin conexión — guardado localmente, se sincronizará");
        return;
      }

      // Subir foto si hay (solo con conexión)
      const fotoInput = document.getElementById("mv-foto-input");
      const fotoFile = fotoInput._scannedFile || fotoInput.files[0];
      if (fotoFile && mv?.id) {
        await API.uploadFotoMovement(mv.id, fotoFile);
      }
      closeModal();
      await load();
      App.toast("Movimiento guardado");
    } catch (err) {
      App.toast("Error: " + err.message);
    } finally {
      btn.disabled = false;
    }
  }

  function openAjusteSaldo() {
    const input = document.getElementById("ajuste-saldo");
    input.value = _account.saldo_inicial;
    document.getElementById("ajuste-preview").style.display = "none";
    // oninput (no addEventListener) para no acumular un listener nuevo en cada apertura
    input.oninput = () => {
      const nuevo = parseFloat(input.value);
      if (isNaN(nuevo)) { document.getElementById("ajuste-preview").style.display = "none"; return; }
      const diff = nuevo - _account.saldo_inicial;
      document.getElementById("ajuste-prev-actual").textContent = CLP(_account.saldo_inicial);
      document.getElementById("ajuste-prev-diff").textContent = (diff >= 0 ? "+" : "") + CLP(diff);
      document.getElementById("ajuste-prev-diff").style.color = diff >= 0 ? "var(--success)" : "var(--danger)";
      document.getElementById("ajuste-preview").style.display = "block";
    };
    document.getElementById("ajuste-modal").classList.add("open");
  }

  function closeAjusteModal() {
    document.getElementById("ajuste-modal").classList.remove("open");
  }

  async function saveAjuste() {
    const nuevo = parseFloat(document.getElementById("ajuste-saldo").value);
    if (isNaN(nuevo) || nuevo < 0) return App.toast("Ingresa un monto válido");
    const btn = document.getElementById("ajuste-save-btn");
    btn.disabled = true;
    try {
      await API.updateSaldo(nuevo);
      closeAjusteModal();
      await load();
      App.toast("Saldo actualizado");
    } catch (err) {
      App.toast("Error: " + err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function addFoto(mvId, input) {
    const file = input.files[0];
    if (!file) return;
    Scanner.showUI(file, async (enhanced) => {
      try {
        await API.addFotoMovement(mvId, enhanced);
        await load();
        App.toast("Foto agregada");
      } catch (err) { App.toast("Error: " + err.message); }
    });
  }

  function filterMovements() {
    const q    = (document.getElementById("mv-search")?.value || "").toLowerCase();
    const tipo = document.getElementById("mv-filter-tipo")?.value || "";
    const items = document.querySelectorAll(".mv-item[data-id]");
    let visible = 0;
    items.forEach(el => {
      const text = el.dataset.text || "";
      const t    = el.dataset.tipo || "";
      const show = (!q || text.includes(q)) && (!tipo || t === tipo);
      el.style.display = show ? "" : "none";
      if (show) visible++;
    });
    const empty = document.getElementById("mv-empty");
    if (empty) empty.style.display = visible === 0 ? "" : "none";
  }

  async function initAccount() {
    const saldo = parseFloat(document.getElementById("init-saldo").value);
    if (isNaN(saldo)) return App.toast("Ingresa un saldo válido");
    try {
      await API.initAccount(saldo);
      await load();
      App.toast("✓ Cuenta inicializada");
    } catch (err) {
      App.toast("Error: " + err.message);
    }
  }

  async function editMovement(id) {
    const mv = _account.movements.find(m => m.id === id);
    if (mv) openModal(mv);
  }

  async function deleteMovement(id) {
    if (!confirm("¿Eliminar este movimiento?")) return;
    try {
      await API.deleteMovement(id);
      await load();
      App.toast("✓ Eliminado");
    } catch (err) {
      App.toast("Error: " + err.message);
    }
  }

  function bind() {
    document.getElementById("acc-add-btn")?.addEventListener("click", () => openModal());
    const onFotoSelected = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      // Abrir scanner para mejorar la foto
      Scanner.showUI(file, (enhancedFile, previewUrl) => {
        // Guardar archivo mejorado en el input de forma accesible
        document.getElementById("mv-foto-input")._scannedFile = enhancedFile;
        const img = document.getElementById("mv-foto-preview");
        img.src = previewUrl;
        img.style.display = "block";
      });
    };
    document.getElementById("mv-foto-input")?.addEventListener("change", onFotoSelected);
    document.getElementById("mv-foto-gallery-input")?.addEventListener("change", onFotoSelected);
    document.getElementById("mv-modal")?.addEventListener("click", (e) => {
      if (e.target === document.getElementById("mv-modal")) closeModal();
    });
    document.getElementById("ajuste-modal")?.addEventListener("click", (e) => {
      if (e.target === document.getElementById("ajuste-modal")) closeAjusteModal();
    });
    load();
  }

  return { render, bind, load, closeModal, saveMovement, editMovement, deleteMovement, initAccount, openModal, openAjusteSaldo, closeAjusteModal, saveAjuste, filterMovements, addFoto, toggleHistory };
})();
