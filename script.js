/* ============================================================
   FAMILY NEAT — script.js
   Navegación entre pantallas + integración real con Firebase
   (Firestore para datos, Authentication anónima para poder
   leer/escribir según las reglas de seguridad).
   ============================================================ */

(() => {
  'use strict';

  /* ================================================================
     0. FIREBASE — inicialización
     ================================================================ */
  let db = null;
  let firebaseListo = false;
  let avatarImagenAdultoTemp = null;

  async function inicializarFirebase() {
  try {
    if (!window.FIREBASE_CONFIG || window.FIREBASE_CONFIG.apiKey === 'PEGA_AQUI_TU_API_KEY') {
      throw new Error('Falta configurar firebase-config.js con las claves de tu proyecto.');
    }
    firebase.initializeApp(window.FIREBASE_CONFIG);
    console.log('[FN] 1 inicio Firebase', Math.round(performance.now()), 'ms');
    db = firebase.firestore();

    const auth = firebase.auth();
    auth.languageCode = 'es';
    // Esperamos a que Firebase recupere la sesión guardada (si la hay).
    const usuario = await new Promise((resolve) => {
      const dejarDeEscuchar = auth.onAuthStateChanged((u) => { dejarDeEscuchar(); resolve(u); });
    });
    console.log('[FN] 2 sesion recuperada', Math.round(performance.now()), 'ms');
    if (!usuario) await auth.signInAnonymously();
    console.log('[FN] 3 autenticado', Math.round(performance.now()), 'ms');
  } catch (error) {
    console.error('[Family Neat] Error al inicializar Firebase:', error.message);
    throw error;
  }
}

  /* ================================================================
     0. UTILIDADES GENERALES
     ================================================================ */
  const PALETA_AVATARES = ['#FF6B5B', '#4FA8E0', '#00C9A7', '#9B79F0', '#FF9F43'];
  const colorAleatorio = () => PALETA_AVATARES[Math.floor(Math.random() * PALETA_AVATARES.length)];

  const ESTANCIA_LABEL = { salon: 'Salón', cocina: 'Cocina', bano: 'Baño', habitacion: 'Habitación' };
  const ESTANCIAS_BASE = { ...ESTANCIA_LABEL };
  let estanciasPersonalizadas = []; // [{ clave, nombre, color }] guardadas en la familia
  let estanciasOcultas = []; // claves de las estancias de serie que la familia ha borrado
  let ultimasTareasHijo = [];

  function etiquetaEstancia(clave) {
    return ESTANCIA_LABEL[clave] || 'Otra';
  }

  // Añade las estancias propias de la familia: etiquetas, colores (con una
  // hoja de estilos generada) y las listas desplegables de las tareas.
  function aplicarEstancias(lista, ocultas) {
    const limpia = (Array.isArray(lista) ? lista : [])
      .filter((e) => e && /^[\w-]+$/.test(e.clave || '') && /^#[0-9a-f]{6}$/i.test(e.color || '') && e.nombre);
    const quitadas = (Array.isArray(ocultas) ? ocultas : []).filter((k) => k in ESTANCIAS_BASE);
    const cambio = JSON.stringify([limpia, quitadas]) !== JSON.stringify([estanciasPersonalizadas, estanciasOcultas]);
    estanciasPersonalizadas = limpia;
    estanciasOcultas = quitadas;
    Object.keys(ESTANCIA_LABEL).forEach((k) => { delete ESTANCIA_LABEL[k]; });
    Object.entries(ESTANCIAS_BASE).forEach(([k, n]) => { if (!quitadas.includes(k)) ESTANCIA_LABEL[k] = n; });
    limpia.forEach((e) => { ESTANCIA_LABEL[e.clave] = e.nombre; });
    let estilo = document.getElementById('estilos-estancias');
    if (!estilo) { estilo = document.createElement('style'); estilo.id = 'estilos-estancias'; document.head.appendChild(estilo); }
    estilo.textContent = limpia.map((e) => `
      .tarjeta-tarea[data-estancia="${e.clave}"]{ border-left-color:${e.color}; }
      [data-estancia="${e.clave}"] .figura.cuadrado{ color:${e.color}; }
      .chip-estancia[data-estancia="${e.clave}"]{ background:${e.color}22; color:${e.color}; }`).join('');
    ['estancia-nueva-tarea', 'auto-estancia'].forEach((id) => {
      const select = document.getElementById(id);
      if (!select) return;
      const actual = select.value;
      select.innerHTML = Object.entries(ESTANCIA_LABEL).map(([k, n]) => `<option value="${k}">${escaparHTML(n)}</option>`).join('');
      if (actual && ESTANCIA_LABEL[actual]) select.value = actual;
    });
    renderizarListaEstancias();
    if (cambio) {
      if (typeof renderizarTareasPadre === 'function' && ESTADO.miembroActual?.rol === 'padre') renderizarTareasPadre();
      if (ESTADO.miembroActual?.rol === 'hijo' && ultimasTareasHijo.length) renderizarTareasHijo(ultimasTareasHijo);
    }
  }

  function renderizarListaEstancias() {
    const ul = document.getElementById('lista-estancias');
    const resumen = document.getElementById('ajustes-valor-estancias');
    if (resumen) resumen.textContent = `${Object.keys(ESTANCIA_LABEL).length} estancias${estanciasPersonalizadas.length ? ` (${estanciasPersonalizadas.length} propias)` : ''}`;
    if (!ul) return;
    const colorBase = { salon: '#FF6B5A', cocina: '#FF9F1C', bano: '#3AA0E6', habitacion: '#8B6CF0' };
    ul.innerHTML = Object.entries(ESTANCIAS_BASE).filter(([k]) => !estanciasOcultas.includes(k)).map(([k, n]) =>
      `<li><span class="punto" style="background:${colorBase[k]}"></span><span class="nombre">${n}</span><button class="btn-borrar-estancia" type="button" data-clave="${k}" data-nombre="${n}" aria-label="Eliminar ${n}">🗑️</button></li>`).join('')
      + estanciasPersonalizadas.map((e) =>
      `<li><span class="punto" style="background:${e.color}"></span><span class="nombre">${escaparHTML(e.nombre)}</span><button class="btn-borrar-estancia" type="button" data-clave="${e.clave}" data-nombre="${escaparHTML(e.nombre)}" aria-label="Eliminar ${escaparHTML(e.nombre)}">🗑️</button></li>`).join('');
  }

  async function guardarEstancias(lista, ocultas = estanciasOcultas) {
    await refFamilia().update({ estancias: lista, estanciasOcultas: ocultas });
    aplicarEstancias(lista, ocultas);
  }

  function inicializarEstancias() {
    const form = document.getElementById('form-estancia');
    const colores = document.getElementById('colores-estancia');
    const inputColor = document.getElementById('estancia-color');
    if (!form) return;
    // Fuera de Ajustes, para poder abrirla también desde «Crear tarea».
    document.getElementById('app').appendChild(document.getElementById('modal-estancias'));
    const marcar = () => colores.querySelectorAll('.muestra-color').forEach((b) => b.classList.toggle('activo', b.dataset.color.toLowerCase() === inputColor.value.toLowerCase()));
    colores.addEventListener('click', (e) => {
      const b = e.target.closest('.muestra-color');
      if (b) { inputColor.value = b.dataset.color; marcar(); }
    });
    inputColor.addEventListener('input', marcar);
    marcar();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nombre = document.getElementById('estancia-nombre').value.replace(/[<>"]/g, '').trim();
      if (!nombre) { document.getElementById('estancia-nombre').closest('.campo-form').classList.add('con-error'); return; }
      if (Object.values(ESTANCIA_LABEL).some((n) => n.toLowerCase() === nombre.toLowerCase())) { mostrarToast('Ya existe una estancia con ese nombre', 'error'); return; }
      const boton = form.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        const clave = `c${Date.now().toString(36)}`;
        await guardarEstancias([...estanciasPersonalizadas, { clave, nombre, color: inputColor.value }]);
        if (document.getElementById('modal-nueva-tarea').open) {
          document.getElementById('estancia-nueva-tarea').value = clave;
          document.getElementById('modal-estancias').close();
        }
        form.reset();
        marcar();
        mostrarToast(`Estancia «${nombre}» creada`, 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo crear la estancia', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    document.getElementById('lista-estancias')?.addEventListener('click', async (e) => {
      const boton = e.target.closest('.btn-borrar-estancia');
      if (!boton) return;
      // Sin ninguna estancia no se podrían crear tareas.
      if (Object.keys(ESTANCIA_LABEL).length <= 1) { mostrarToast('Tiene que quedar al menos una estancia', 'error'); return; }
      if (!await confirmarEnApp('Las tareas que la usen pasarán a mostrarse como «Otra».', { titulo: `¿Eliminar «${boton.dataset.nombre}»?` })) return;
      try {
        const { clave } = boton.dataset;
        await guardarEstancias(estanciasPersonalizadas.filter((x) => x.clave !== clave),
          clave in ESTANCIAS_BASE ? [...estanciasOcultas, clave] : estanciasOcultas);
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo eliminar la estancia', 'error');
      }
    });
  }
  const ESTADO_LABEL = {
    pendiente: { texto: '🕓 Pendiente', clase: 'estado-pendiente' },
    revision: { texto: '⏳ En revisión', clase: 'estado-revision' },
    aprobada: { texto: '✅ Aprobada', clase: 'estado-aprobada' },
    rechazada: { texto: '↩️ Rechazada', clase: 'estado-rechazada' },
  };

  function escaparHTML(texto) {
    return String(texto ?? '').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function normalizarCodigo(valor) {
    return (valor || '').toUpperCase().replace('NEAT-', '').replace(/\s/g, '').trim();
  }

  // Hash simple con Web Crypto (SHA-256). No sustituye a un backend con
  // sal + pimienta, pero evita guardar PIN/contraseñas en texto plano.
  async function hashTexto(texto) {
    const datos = new TextEncoder().encode(texto);
    const hashBuffer = await crypto.subtle.digest('SHA-256', datos);
    return Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function generarCodigoFamilia() {
    for (let intento = 0; intento < 6; intento++) {
      const codigo = String(Math.floor(100000 + Math.random() * 900000));
      const existe = await db.collection('familias').where('codigo', '==', codigo).limit(1).get();
      if (existe.empty) return codigo;
    }
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  // Paga de un hijo. Si aún no tiene una propia, usa la antigua paga común.
  function pagaDeHijo(hijo) {
    return {
      importe: Number(hijo.pagaImporte ?? ESTADO.familiaActual?.pagaImporte) || 0,
      frecuencia: hijo.pagaFrecuencia || ESTADO.familiaActual?.pagaFrecuencia || 'semanal',
    };
  }

  function usaPagaFija() {
    return ESTADO.familiaActual?.modoPago === 'paga' && document.body.dataset.gestion !== 'puntos';
  }

  function renderizarPagasHijos() {
    const caja = document.getElementById('lista-pagas-hijos');
    if (!caja) return;
    if (!ESTADO.hijosFamiliaCache.length) { caja.innerHTML = '<p>Primero añade un hijo a tu familia.</p>'; return; }
    caja.innerHTML = ESTADO.hijosFamiliaCache.map((h) => {
      const { importe, frecuencia } = pagaDeHijo(h);
      const nombre = escaparHTML(h.nombre);
      return `<div class="fila-doble fila-paga" data-id="${h.id}">
        <div class="campo-form"><label>${nombre} (€)</label>
          <input type="number" min="0" step="0.01" placeholder="0" value="${importe || ''}" aria-label="Paga de ${nombre}"></div>
        <div class="campo-form"><label>Frecuencia</label>
          <select aria-label="Frecuencia de ${nombre}">${['semanal', 'quincenal', 'mensual'].map((f) =>
            `<option value="${f}"${f === frecuencia ? ' selected' : ''}>${f[0].toUpperCase() + f.slice(1)}</option>`).join('')}</select></div>
      </div>
      ${usaPagaFija() ? `${h.pagaRetenida ? `<p><strong>⚠️ Paga de ${nombre} retenida</strong></p>` : ''}
      <button class="btn btn-secondary btn-pagar-ajustes" type="button" data-id="${h.id}">💰 Pagar a ${nombre}</button>` : ''}`;
    }).join('');
  }

  // Abona la paga más los extras acumulados. La transacción lee el saldo
  // pendiente en el momento, para no pagar dos veces los mismos extras.
  async function pagarPaga(miembroId) {
    const miembroRef = refFamilia().collection('miembros').doc(miembroId);
    return db.runTransaction(async (tx) => {
      const doc = await tx.get(miembroRef);
      if (!doc.exists) throw new Error('El hijo ya no existe.');
      const datos = doc.data();
      const extras = Number(datos.pagaExtras) || 0;
      const total = Math.round((pagaDeHijo(datos).importe + extras) * 100) / 100;
      if (total <= 0) return 0;
      tx.update(miembroRef, {
        saldoDinero: firebase.firestore.FieldValue.increment(total),
        pagaExtras: 0,
        pagaRetenida: firebase.firestore.FieldValue.delete(),
        pagaDesde: fechaISOConDias(0),
        ultimaPaga: fechaISOConDias(0),
      });
      tx.set(refFamilia().collection('movimientos').doc(), {
        miembroId,
        texto: extras > 0 ? `Paga (incluye ${formatearDinero(extras)} extra)` : 'Paga',
        importe: total,
        creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
      });
      return total;
    });
  }

  // ---- Paga automática al cumplirse el plazo ----
  function siguientePaga(desde, frecuencia) {
    const [a, m, d] = desde.split('-').map(Number);
    const f = frecuencia === 'mensual' ? new Date(a, m, Math.min(d, new Date(a, m + 1, 0).getDate()))
      : new Date(a, m - 1, d + (frecuencia === 'quincenal' ? 15 : 7));
    return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
  }

  // Tareas del periodo sin entregar. Las adicionales y las quitadas no cuentan.
  function tareasSinEntregar(tareas, miembroId, desde, hasta) {
    return tareas.filter((t) => t.miembroId === miembroId && !t.extra && !(t.cerrada && t.ocultaHijo && t.fueraDePlazo === false)
      && (t.estado === 'pendiente' || t.estado === 'rechazada') && t.fecha >= desde && t.fecha < hasta);
  }

  let revisandoPagas = false;
  async function revisarPagas() {
    if (revisandoPagas || !ESTADO.familiaActual) return;
    revisandoPagas = true;
    try {
      const fRef = refFamilia();
      const familia = (await fRef.get({ source: 'server' })).data() || {};
      if (familia.modoPago !== 'paga' || familia.modoGestion === 'puntos') return;
      const hijos = await fRef.collection('miembros').where('rol', '==', 'hijo').get({ source: 'server' });
      const tareas = (await fRef.collection('tareas').get({ source: 'server' })).docs.map((d) => d.data());
      const hoy = fechaISOConDias(0);
      for (const hijo of hijos.docs) {
        let retenida = null;
        await db.runTransaction(async (tx) => {
          const datos = (await tx.get(hijo.ref)).data();
          if (!datos?.aprobado || datos.pagaRetenida) return;
          const importe = Number(datos.pagaImporte ?? familia.pagaImporte) || 0;
          const frecuencia = datos.pagaFrecuencia || familia.pagaFrecuencia || 'semanal';
          if (!datos.pagaDesde) {
            // Primera vez: se empieza a contar sin pagar atrasos antiguos.
            const reciente = datos.ultimaPaga && siguientePaga(datos.ultimaPaga, frecuencia) > hoy;
            tx.update(hijo.ref, { pagaDesde: reciente ? datos.ultimaPaga : hoy });
            return;
          }
          const vence = siguientePaga(datos.pagaDesde, frecuencia);
          const extras = Number(datos.pagaExtras) || 0;
          const total = Math.round((importe + extras) * 100) / 100;
          if (hoy < vence || total <= 0) return;
          const faltan = tareasSinEntregar(tareas, hijo.id, datos.pagaDesde, vence);
          if (faltan.length) {
            tx.update(hijo.ref, { pagaRetenida: { fecha: vence, tareas: faltan.map((t) => t.titulo) } });
            const avisoPaga = fRef.collection('notificaciones').doc(`paga_${hijo.id}_${vence}`);
            retenida = avisoPaga;
            tx.set(avisoPaga, {
              tipo: 'paga-retenida',
              texto: `La paga de ${datos.nombre} está retenida. Puedes aprobarla en Ajustes, Modo de pago.`,
              miembroId: hijo.id, leida: false,
              creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
            });
            return;
          }
          tx.update(hijo.ref, {
            saldoDinero: firebase.firestore.FieldValue.increment(total),
            pagaExtras: 0, pagaDesde: vence, ultimaPaga: hoy,
          });
          tx.set(fRef.collection('movimientos').doc(), {
            miembroId: hijo.id, texto: 'Paga automática', importe: total,
            creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
          });
        });
        if (retenida) avisarServidor(retenida);
      }
    } catch (error) {
      console.error('No se pudo revisar la paga:', error);
    } finally {
      revisandoPagas = false;
    }
  }

  function renderizarPagaRetenida(miembro) {
    const aviso = document.getElementById('aviso-paga-retenida');
    if (!aviso) return;
    aviso.hidden = !miembro.pagaRetenida;
    aviso.querySelector('ul').innerHTML = (miembro.pagaRetenida?.tareas || []).map((t) => `<li>${escaparHTML(t)}</li>`).join('');
  }

  function formatearDinero(valor) {
    return `${Number(valor || 0).toFixed(2).replace('.', ',')} €`;
  }

  // Las tareas creadas cuando la familia usa "Paga fija" no llevan un
  // importe propio (van dentro de la paga periódica), así que en vez de
  // mostrar 0,00€ mostramos la palabra "Paga".
  function textoDineroTarea(tarea) {
    if (tarea.extra) return `${formatearDinero(tarea.dinero)} ${tarea.extra === 'puntual' ? 'pago extra' : 'extra en la paga'}`;
    return tarea.paga ? 'Paga' : formatearDinero(tarea.dinero);
  }

  // Convierte una fecha en formato ISO (yyyy-mm-dd) a algo legible en
  // español. Si no viene en ese formato (datos antiguos), la muestra tal cual.
  function formatearFecha(fechaISO) {
    if (!fechaISO) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaISO)) return fechaISO;

    const [anio, mes, dia] = fechaISO.split('-').map(Number);
    const fecha = new Date(anio, mes - 1, dia);
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const manana = new Date(hoy); manana.setDate(hoy.getDate() + 1);

    if (fecha.getTime() === hoy.getTime()) return 'Hoy';
    if (fecha.getTime() === manana.getTime()) return 'Mañana';

    const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    return `${dia} ${MESES[mes - 1]}`;
  }

  // Identificador del periodo del ranking: fecha (AAAA-MM-DD) del último cierre,
  // según el día y la hora que han elegido los padres (por defecto, lunes 00:00).
  const DIAS_RANKING = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  function obtenerIdSemanaActual(datos = ESTADO.familiaActual || {}) {
    const dia = Number(datos.rankingDia ?? 1);
    const [h, m] = (datos.rankingHora || '00:00').split(':').map(Number);
    const ahora = new Date();
    const cierre = new Date(ahora);
    cierre.setDate(ahora.getDate() - ((ahora.getDay() - dia + 7) % 7));
    cierre.setHours(h, m, 0, 0);
    if (cierre > ahora) cierre.setDate(cierre.getDate() - 7);
    const dos = (n) => String(n).padStart(2, '0');
    return `${cierre.getFullYear()}-${dos(cierre.getMonth() + 1)}-${dos(cierre.getDate())}`;
  }

  // Confirmación dentro de la app (sustituye al confirm() del navegador).
  function confirmarEnApp(texto, { titulo = '¿Seguro?', aceptar = 'Eliminar' } = {}) {
    const modal = document.getElementById('modal-confirmar');
    document.getElementById('confirmar-titulo').textContent = titulo;
    document.getElementById('confirmar-texto').textContent = texto;
    const botonSi = document.getElementById('confirmar-aceptar');
    const botonNo = document.getElementById('confirmar-cancelar');
    botonSi.textContent = aceptar;
    return new Promise((resolver) => {
      let respuesta = false;
      const fin = () => { botonSi.onclick = botonNo.onclick = null; modal.removeEventListener('close', fin); resolver(respuesta); };
      botonSi.onclick = () => { respuesta = true; modal.close(); };
      botonNo.onclick = () => modal.close();
      modal.addEventListener('close', fin);
      modal.showModal();
    });
  }

  function fechaISOConDias(dias) {
    const d = new Date();
    d.setDate(d.getDate() + dias);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // Momento límite de una tarea (hora local); sin hora, el final del día.
  function limiteDeTarea(t) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.fecha || '')) return null;
    const [a, m, d] = t.fecha.split('-').map(Number);
    const [hh, mm] = /^\d{2}:\d{2}$/.test(t.hora || '') ? t.hora.split(':').map(Number) : [23, 59];
    return new Date(a, m - 1, d, hh, mm, 59);
  }

  // Tareas sin hacer cuando acaba el plazo: avisa a los padres (una sola vez
  // por tarea) y reinicia las automáticas en cuanto pasa la medianoche. No hay servidor con tareas programadas, así que lo hace la
  // app abierta (en cualquier dispositivo de la familia) cada minuto.
  let tareasVigiladas = [];
  let revisandoTareas = false;
  async function revisarTareasVencidas(tareas) {
    if (tareas) tareasVigiladas = tareas;
    if (revisandoTareas || !ESTADO.familiaActual) return;
    const ahora = new Date();
    const hoy = fechaISOConDias(0);
    const candidatas = tareasVigiladas.filter((t) => {
      if (t.cerrada || t.fueraDePlazo || (t.estado !== 'pendiente' && t.estado !== 'rechazada')) return false;
      const limite = limiteDeTarea(t);
      return limite && limite < ahora;
    });
    if (!candidatas.length) return;
    revisandoTareas = true;
    try {
      for (const t of candidatas) {
        const tareaRef = refFamilia().collection('tareas').doc(t.id);
        let avisoVencida = null;
        await db.runTransaction(async (tx) => {
          const doc = await tx.get(tareaRef);
          if (!doc.exists) return;
          const actual = doc.data();
          if (actual.estado !== 'pendiente' && actual.estado !== 'rechazada') return;
          const cambios = {};
          if (!actual.vencidaAvisada) {
            cambios.vencidaAvisada = true;
            avisoVencida = refFamilia().collection('notificaciones').doc(`vencida_${doc.id}`);
            tx.set(avisoVencida, {
              tipo: 'tarea-vencida',
              texto: `${actual.miembroNombre || 'Tu hijo/a'} no ha hecho «${actual.titulo}» a tiempo.`,
              miembroId: actual.miembroId || '',
              tareaId: doc.id,
              leida: false,
              creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
            });
          }
          // Las tareas automáticas de un día anterior se reinician: se borra
          // la vieja (se conserva en el historial) y la de hoy la crea la automatización.
          if (actual.automatizacionId && actual.fecha < hoy) tx.update(tareaRef, { ...cambios, cerrada: true });
          else if (Object.keys(cambios).length) tx.update(tareaRef, cambios);
        });
        if (avisoVencida) avisarServidor(avisoVencida);
      }
    } catch (error) {
      console.error('No se pudo revisar el plazo de las tareas:', error);
    } finally {
      revisandoTareas = false;
    }
  }
  let automatizaciones = [];
  let generandoAutomaticas = false;
  const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  function escucharAutomatizaciones() {
    return refFamilia().collection('automatizaciones').onSnapshot((snap) => {
      automatizaciones = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderizarAutomatizaciones();
      generarTareasAutomaticas();
    }, (error) => console.error('No se pudieron cargar las automatizaciones:', error));
  }

  // Datos de la tarea de hoy a partir de una automatización. Si se crea a mano
  // (alta o reinicio) con la hora límite ya pasada, se da de plazo todo el día
  // para que no nazca vencida ni avise al padre.
  function tareaDeHoy(a, automatizacionId, { ampliarPlazo = false } = {}) {
    const esPaga = ESTADO.familiaActual?.modoPago === 'paga';
    const hoy = fechaISOConDias(0);
    let hora = a.hora || '20:00';
    if (ampliarPlazo && limiteDeTarea({ fecha: hoy, hora }) < new Date()) hora = '23:59';
    return {
      titulo: a.titulo, estancia: a.estancia, miembroId: a.miembroId, miembroNombre: a.miembroNombre || '',
      dinero: esPaga || document.body.dataset.gestion === 'puntos' ? 0 : (a.dinero || 0), paga: esPaga && !(document.body.dataset.gestion === 'puntos'), puntos: a.puntos || 0,
      fecha: hoy, hora, estado: 'pendiente', automatizacionId,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    };
  }

  // Deja como nuevas las tareas automáticas de hoy. Las que están en revisión
  // se respetan para no perder lo que el hijo ya ha marcado como hecho.
  async function reiniciarTareasAutomaticas() {
    const hoy = fechaISOConDias(0);
    const diaHoy = new Date().getDay();
    const familiaRef = refFamilia();
    const tareasRef = familiaRef.collection('tareas');
    const autoRefs = automatizaciones.map((a) => familiaRef.collection('automatizaciones').doc(a.id));

    return db.runTransaction(async (tx) => {
      // En Firestore, todas las lecturas van antes que las escrituras.
      const autos = await Promise.all(autoRefs.map((ref) => tx.get(ref)));
      const lista = await tareasRef.get({ source: 'server' });
      const existentes = await Promise.all(lista.docs
        .filter((d) => d.data().automatizacionId)
        .map((d) => tx.get(d.ref)));
      let creadas = 0;

      autos.filter((doc) => doc.exists).forEach((doc) => {
        const a = doc.data();
        const suyas = existentes.filter((t) => t.exists && t.data().automatizacionId === doc.id);
        suyas.filter((t) => t.data().estado !== 'revision' && t.data().fecha === hoy).forEach((t) => tx.delete(t.ref));

        // Toca hoy por calendario, porque se creó hoy o porque ya tenía tarea hoy.
        const creadaHoy = a.creadoEn?.toDate?.().toDateString() === new Date().toDateString();
        const tocaHoy = (a.dias || []).includes(diaHoy) || creadaHoy || suyas.some((t) => t.data().fecha === hoy);
        const enRevision = suyas.some((t) => t.data().estado === 'revision' && t.data().fecha === hoy);
        if (!tocaHoy || enRevision) return;

        tx.set(tareasRef.doc(), tareaDeHoy(a, doc.id, { ampliarPlazo: true }));
        tx.update(doc.ref, { ultimaGeneracion: hoy });
        creadas++;
      });
      return creadas;
    });
  }

  // Crea la tarea de hoy de cada automatización que toque (una vez al día).
  async function generarTareasAutomaticas() {
    if (generandoAutomaticas || !ESTADO.familiaActual) return;
    const hoy = fechaISOConDias(0);
    const diaHoy = new Date().getDay();
    const pendientes = automatizaciones.filter((a) => a.ultimaGeneracion !== hoy && (a.dias || []).includes(diaHoy));
    if (!pendientes.length) return;
    generandoAutomaticas = true;
    try {
      for (const a of pendientes) {
        const autoRef = refFamilia().collection('automatizaciones').doc(a.id);
        const nuevaRef = refFamilia().collection('tareas').doc();
        await db.runTransaction(async (tx) => {
          const doc = await tx.get(autoRef);
          if (!doc.exists || doc.data().ultimaGeneracion === hoy) return;
          tx.update(autoRef, { ultimaGeneracion: hoy });
          tx.set(nuevaRef, tareaDeHoy(doc.data(), doc.id));
        });
        avisarServidor(nuevaRef);
      }
    } catch (error) {
      console.error('No se pudieron crear las tareas automáticas:', error);
    } finally {
      generandoAutomaticas = false;
    }
  }

  function textoDiasAutomatizacion(dias) {
    if ((dias || []).length === 7) return 'Todos los días';
    return [1, 2, 3, 4, 5, 6, 0].filter((d) => dias.includes(d)).map((d) => DIAS_CORTOS[d]).join(', ');
  }

  function renderizarAutomatizaciones() {
    const ul = document.getElementById('lista-automatizaciones');
    const resumen = document.getElementById('ajustes-valor-automatizacion');
    const botonReiniciar = document.getElementById('btn-reiniciar-automaticas');
    if (botonReiniciar) botonReiniciar.hidden = automatizaciones.length === 0;
    if (resumen) resumen.textContent = automatizaciones.length
      ? `${automatizaciones.length} ${automatizaciones.length === 1 ? 'tarea automática' : 'tareas automáticas'}`
      : 'Sin tareas automáticas';
    if (!ul) return;
    if (!automatizaciones.length) {
      ul.innerHTML = '<li class="vacio">Aún no hay tareas automáticas</li>';
      return;
    }
    ul.innerHTML = automatizaciones.map((a) => `
      <li><div><strong>${escaparHTML(a.titulo)}</strong><small>${escaparHTML(a.miembroNombre || '')} · ${textoDiasAutomatizacion(a.dias)} · ${escaparHTML(a.hora || '')}</small></div>
      <button class="btn-borrar-auto" type="button" data-id="${a.id}" data-titulo="${escaparHTML(a.titulo)}" aria-label="Eliminar ${escaparHTML(a.titulo)}">🗑️</button></li>`).join('');
  }

  // Una automatización por hijo. La primera tarea aparece hoy, en el mismo guardado.
  async function crearAutomatizaciones(base, hijos) {
    const lote = db.batch();
    const nuevas = [];
    hijos.forEach((hijo) => {
      const autoRef = refFamilia().collection('automatizaciones').doc();
      const automatizacion = {
        ...base,
        miembroId: hijo.value,
        miembroNombre: hijo.dataset.nombre,
        ultimaGeneracion: fechaISOConDias(0),
        creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
      };
      lote.set(autoRef, automatizacion);
      const tareaRef = refFamilia().collection('tareas').doc();
      nuevas.push(tareaRef);
      lote.set(tareaRef, tareaDeHoy(automatizacion, autoRef.id, { ampliarPlazo: true }));
    });
    await lote.commit();
    nuevas.forEach(avisarServidor);
  }

  /* ---- Opciones de «Crear tarea»: repetición y estancia nueva ---- */
  function reiniciarOpcionesTarea(editando) {
    document.getElementById('repetir-nueva-tarea').checked = false;
    document.getElementById('campo-repetir-tarea').hidden = editando;
    document.getElementById('detalle-repetir-tarea').hidden = true;
    document.getElementById('campo-fecha-tarea').hidden = false;
    document.querySelectorAll('#dias-repetir-tarea .chip-tipo').forEach((c) => { c.classList.add('activo'); c.setAttribute('aria-pressed', 'true'); });
    // Cada tarea nueva empieza solo con el primer hijo marcado.
    if (!editando) document.getElementById('hijos-extra-nueva-tarea').innerHTML = '';
  }

  function inicializarOpcionesTarea() {
    const repetir = document.getElementById('repetir-nueva-tarea');
    repetir.addEventListener('change', () => {
      document.getElementById('detalle-repetir-tarea').hidden = !repetir.checked;
      document.getElementById('campo-fecha-tarea').hidden = repetir.checked;
    });
    // Una tarea adicional es un encargo puntual: no se puede repetir.
    document.getElementById('extra-nueva-tarea').addEventListener('change', (e) => {
      if (e.target.checked && repetir.checked) { repetir.checked = false; repetir.dispatchEvent(new Event('change')); }
      document.getElementById('campo-repetir-tarea').hidden = e.target.checked;
    });
    document.getElementById('dias-repetir-tarea').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip-tipo');
      if (chip) chip.setAttribute('aria-pressed', String(chip.classList.toggle('activo')));
    });

  }

  /* ---- Desplegables para elegir varios hijos ---- */
  function inicializarMultiHijos() {
    document.querySelectorAll('.multi-hijos').forEach((desplegable) => {
      const lista = desplegable.querySelector('.lista-hijos-auto');
      const resumen = desplegable.querySelector('summary');
      const pintar = () => {
        const nombres = [...lista.querySelectorAll('input:checked')].map((i) => i.dataset.nombre);
        resumen.textContent = nombres.join(', ') || 'Elige hijos';
      };
      lista.addEventListener('change', pintar);
      new MutationObserver(pintar).observe(lista, { childList: true });
      desplegable.closest('form').addEventListener('reset', () => setTimeout(pintar));
      desplegable.closest('dialog').addEventListener('close', () => { desplegable.open = false; });
      // Se cierra al tocar fuera.
      desplegable.closest('dialog').addEventListener('click', (e) => {
        if (!desplegable.contains(e.target)) desplegable.open = false;
      });
    });
  }

  /* ---- Botón de ayuda ---- */
  document.addEventListener('click', (evento) => {
    const modal = document.getElementById('modal-ayuda');
    if (evento.target.closest('[data-accion="ver-tutorial"]')) { modal.close(); return; }
    if (!evento.target.closest('[data-accion="abrir-ayuda"]')) return;
    const preguntas = ESTADO.miembroActual?.rol === 'hijo' ? [
      ['¿Cómo gano premios?', 'Pulsa «Marcar como hecha» al terminar una tarea. Cuando la aprueben, recibes el premio.'],
      ['He olvidado mi PIN', 'Pide a tu padre o madre que lo cambie en Ajustes → Restablecer PIN de un hijo.'],
    ] : [
      ['¿Cómo se unen mis hijos?', 'Con el código de familia. Apruébalos en Ajustes → Gestión de la familia.'],
      ['Mi hijo estrena dispositivo', 'Que toque su perfil en «Inicie sesión aquí» y pulse «Solicitar acceso». Luego dale acceso en Gestión de la familia.'],
      ['¿Cómo elimino un hijo?', 'En Ajustes → Gestión de la familia, pulsa 🚫 junto a su nombre.'],
      ['¿Cómo repito una tarea?', 'Al crearla, marca «¿Quieres asignar esta tarea automáticamente?». Las puedes borrar en Ajustes → Automatización de tareas.'],
    ];
    document.getElementById('ayuda-preguntas').innerHTML = preguntas
      .map(([p, r]) => `<details><summary>${p}</summary><p>${r}</p></details>`).join('');
    modal.showModal();
  });

  function inicializarAutomatizacion() {
    const modalNueva = document.getElementById('modal-nueva-automatizacion');
    const form = document.getElementById('form-nueva-automatizacion');
    const frecuencia = document.getElementById('auto-frecuencia');
    const dias = document.getElementById('auto-dias');
    if (!form) return;

    document.getElementById('btn-nueva-automatizacion')?.addEventListener('click', () => {
      form.reset();
      frecuencia.querySelectorAll('.chip-tipo').forEach((c) => c.classList.toggle('activo', c.dataset.frecuencia === 'todos'));
      dias.hidden = true;
      dias.querySelectorAll('.chip-tipo').forEach((c) => c.classList.remove('activo'));
      form.querySelectorAll('.con-error').forEach((c) => c.classList.remove('con-error'));
      document.getElementById('auto-hijos').innerHTML = (ESTADO.hijosFamiliaCache || [])
        .map((h) => `<label><input type="checkbox" value="${h.id}" data-nombre="${escaparHTML(h.nombre)}"> ${escaparHTML(h.nombre)}</label>`).join('');
      const esPaga = ESTADO.familiaActual?.modoPago === 'paga';
      document.getElementById('auto-campo-dinero').style.display = esPaga ? 'none' : '';
      document.getElementById('auto-campo-paga').style.display = esPaga ? '' : 'none';
      if (!ESTADO.hijosFamiliaCache?.length) { mostrarToast('Primero añade un hijo a tu familia', 'error'); return; }
      modalNueva.showModal();
    });

    frecuencia.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip-tipo');
      if (!chip) return;
      frecuencia.querySelectorAll('.chip-tipo').forEach((c) => c.classList.toggle('activo', c === chip));
      dias.hidden = chip.dataset.frecuencia !== 'algunos';
    });
    dias.addEventListener('click', (e) => e.target.closest('.chip-tipo')?.classList.toggle('activo'));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const titulo = document.getElementById('auto-titulo').value.trim();
      if (!titulo) { document.getElementById('auto-titulo').closest('.campo-form').classList.add('con-error'); return; }
      const todos = frecuencia.querySelector('.activo').dataset.frecuencia === 'todos';
      const elegidos = [...dias.querySelectorAll('.activo')].map((c) => Number(c.dataset.dia));
      if (!todos && !elegidos.length) { mostrarToast('Elige al menos un día', 'error'); return; }
      const hijos = [...document.querySelectorAll('#auto-hijos input:checked')];
      if (!hijos.length) { mostrarToast('Elige al menos un hijo', 'error'); return; }
      const hora = document.getElementById('auto-hora').value || '20:00';
      const boton = form.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        const gestion = document.body.dataset.gestion;
        await crearAutomatizaciones({
          titulo,
          estancia: document.getElementById('auto-estancia').value,
          dinero: gestion === 'puntos' ? 0 : (parseFloat(document.getElementById('auto-dinero').value) || 0),
          puntos: parseInt(document.getElementById('auto-puntos').value, 10) || 0,
          hora,
          dias: todos ? [0, 1, 2, 3, 4, 5, 6] : elegidos,
        }, hijos);
        modalNueva.close();
        mostrarToast(hijos.length > 1 ? `Tarea automática creada para ${hijos.length} hijos` : 'Tarea automática creada', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo crear la tarea automática', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    document.getElementById('btn-reiniciar-automaticas')?.addEventListener('click', async (e) => {
      const boton = e.currentTarget;
      if (ESTADO.miembroActual?.rol !== 'padre') return;
      const confirmado = await confirmarEnApp(
        'Las tareas automáticas de hoy volverán a «Pendiente», incluidas las ya aprobadas (se podrán cobrar otra vez). Las que están en revisión no cambian.',
        { titulo: '¿Reiniciar tareas?', aceptar: 'Reiniciar' });
      if (!confirmado) return;
      boton.disabled = true;
      try {
        const creadas = await reiniciarTareasAutomaticas();
        document.getElementById('modal-automatizacion')?.close();
        mostrarToast(creadas
          ? `${creadas} ${creadas === 1 ? 'tarea reiniciada' : 'tareas reiniciadas'}`
          : 'No había tareas que reiniciar hoy', creadas ? 'exito' : 'info');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudieron reiniciar las tareas. Revisa tu conexión.', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    document.getElementById('lista-automatizaciones')?.addEventListener('click', async (e) => {
      const boton = e.target.closest('.btn-borrar-auto');
      if (!boton) return;
      if (!await confirmarEnApp(`Las tareas que ya se hayan creado no se borran.`, { titulo: `¿Eliminar «${boton.dataset.titulo}»?` })) return;
      try {
        await refFamilia().collection('automatizaciones').doc(boton.dataset.id).delete();
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo eliminar', 'error');
      }
    });
  }

  setInterval(() => {
    revisarTareasVencidas();
    generarTareasAutomaticas();
    if (ESTADO.miembroActual) revisarPagas();
    if (ESTADO.miembroActual?.rol === 'hijo') renderizarTareasHijo(ultimasTareasHijo);
  }, 60000);

  // Comprueba si ha empezado una semana nueva desde la última vez que se
  // reinició el Ranking Semanal y, si es así, pone a 0 los puntos de la
  // semana de todos los hijos. No hay backend con tareas programadas en
  // esta app, así que la comprobación se hace aquí, al entrar cualquier
  // miembro (padre o hijo) a su panel. Se apoya en una transacción sobre
  // el documento de familia para que, aunque varios dispositivos entren
  // a la vez, el reinicio de los hijos solo se dispare una vez por semana.
  async function comprobarYReiniciarRankingSemanal(familiaId) {
    const fRef = db.collection('familias').doc(familiaId);

    try {
      const hijosSnap = await fRef.collection('miembros').where('rol', '==', 'hijo').get();
      const aviso = await db.runTransaction(async (transaccion) => {
        const datos = (await transaccion.get(fRef)).data() || {};
        const id = obtenerIdSemanaActual(datos);
        if (datos.semanaRankingId === id) return null;
        const hijos = [];
        for (const doc of hijosSnap.docs) hijos.push(await transaccion.get(doc.ref));

        const cambios = { semanaRankingId: id };
        const premio = (datos.recompensaSemanal || '').trim();
        if (premio) {
          // La recompensa solo vale para un periodo.
          cambios.recompensaSemanal = firebase.firestore.FieldValue.delete();
          cambios.recompensaSemanaId = firebase.firestore.FieldValue.delete();
        }
        transaccion.update(fRef, cambios);
        hijos.forEach((h) => { if (h.exists) transaccion.update(h.ref, { puntosSemana: 0 }); });

        const maximo = Math.max(0, ...hijos.map((h) => h.data()?.puntosSemana || 0));
        if (!datos.semanaRankingId || datos.rankingAvisar !== true || maximo === 0) return null;
        const ganadores = hijos.filter((h) => h.data()?.puntosSemana === maximo).map((h) => h.data().nombre);
        const ref = fRef.collection('notificaciones').doc(`ranking_${id}`);
        transaccion.set(ref, {
          tipo: 'ranking',
          texto: `🏆 ${ganadores.join(' y ')} ${ganadores.length > 1 ? 'empatan en' : 'gana'} el ranking con ${maximo} Pts.${premio ? ` Premio: ${premio}` : ''}`,
          leida: false,
          creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
        });
        return ref;
      });
      if (aviso) avisarServidor(aviso);
    } catch (error) {
      console.error('No se pudo comprobar el reinicio semanal del ranking:', error);
    }
  }

  // Con la app abierta, el cierre se revisa cada minuto.
  setInterval(() => {
    if (ESTADO.familiaActual?.id && ESTADO.miembroActual) comprobarYReiniciarRankingSemanal(ESTADO.familiaActual.id);
  }, 60000);

  // Renderiza la fecha y la hora de una tarea como dos partes separadas
  // dentro de un mismo bloque (ej. "Hoy · 20:00"). Soporta tareas antiguas
  // que solo tenían el campo "fecha" como texto libre, sin hora.
  function renderizarFechaHora(tarea) {
    const fechaTexto = formatearFecha(tarea.fecha);
    if (!fechaTexto) return '';
    const horaHtml = tarea.hora
      ? `<span class="separador-fh" aria-hidden="true"></span><span>${tarea.hora}</span>`
      : '';
    return `<span class="fecha-hora">${fechaTexto} ${horaHtml}</span>`;
  }

  // Devuelve el HTML de un avatar (foto real > emoji de animal > inicial +
  // color), siempre envuelto en un <span class="avatar">. Se usa en todos
  // los sitios donde aparece un avatar para que sea consistente en toda la app.
  function avatarHTML(miembro, claseExtra) {
    const clase = `avatar${claseExtra ? ' ' + claseExtra : ''}`;
    if (!miembro) return `<span class="${clase}" style="background:${colorAleatorio()}">?</span>`;
    if (miembro.avatarImagen) {
      return `<span class="${clase}"><img src="${miembro.avatarImagen}" alt=""></span>`;
    }
    const contenido = miembro.avatarEmoji || (miembro.nombre || '?').charAt(0).toUpperCase();
    const color = miembro.avatarColor || '#00C9A7';
    return `<span class="${clase}" style="background:${color}">${contenido}</span>`;
  }

  // Actualiza en directo el avatar-header (foto/emoji/inicial) de TODAS las
  // pantallas de dashboard a la vez (incluye el avatar grande del menú de
  // perfil, que también lleva la clase .avatar-header), sin recargar nada.
  function actualizarAvatarCabeceras(miembro) {
    document.querySelectorAll('.avatar-header').forEach((el) => {
      if (miembro.avatarImagen) {
        el.style.backgroundImage = `url(${miembro.avatarImagen})`;
        el.style.background = `url(${miembro.avatarImagen}) center/cover`;
        el.textContent = '';
      } else if (miembro.avatarEmoji) {
        el.style.backgroundImage = 'none';
        el.style.background = miembro.avatarColor || 'var(--color-primary-soft)';
        el.textContent = miembro.avatarEmoji;
      } else {
        el.style.backgroundImage = 'none';
        el.style.background = miembro.avatarColor || 'var(--color-primary-soft)';
        el.textContent = (miembro.nombre || '?').charAt(0).toUpperCase();
      }
    });
  }

    const CLAVE_SESION = 'familyneat_sesion';

  function guardarSesion() {
    if (!ESTADO.familiaActual || !ESTADO.miembroActual) return;
    localStorage.setItem(CLAVE_SESION, JSON.stringify({
      familiaId: ESTADO.familiaActual.id,
      miembroId: ESTADO.miembroActual.id,
    }));
  }

  function borrarSesionGuardada() {
    localStorage.removeItem(CLAVE_SESION);
  }

  function cargarSesionGuardada() {
    try {
      const datos = JSON.parse(localStorage.getItem(CLAVE_SESION) || 'null');
      if (datos && datos.familiaId && datos.miembroId) return datos;
    } catch (error) { /* localStorage corrupto o bloqueado: se ignora */ }
    return null;
  }  

  /* ================================================================
     2. ESTADO EN MEMORIA
     ================================================================ */
  const ESTADO = {
    pantallaActual: null,
    historial: [],
    registroTemporalAdulto: null, // { nombre, email, password }
    registroTemporalHijo: null,   // { nombre, pin, codigo }
    familiaActual: null,          // { id, nombre, codigo }
    miembroActual: null,          // { id, nombre, rol, ... }
    perfilSeleccionado: null,     // miembro elegido en la pantalla de login por perfiles
    tareasFamiliaCache: [],       // última foto de tareas (vista del padre) para filtrar sin recargar
    filtroTareasPadre: 'todas',
    hijosFamiliaCache: [],        // última foto de miembros con rol hijo (vista del padre)
    movimientosFamiliaCache: [],  // última foto de movimientos de toda la familia (vista del padre)
    hijoModalTareasId: null,      // id del hijo cuyo modal de tareas pendientes está abierto (o null)
    listenersActivos: [],         // funciones "unsubscribe" de Firestore en curso
  };

  function limpiarListeners() {
    ESTADO.listenersActivos.forEach((cancelar) => cancelar());
    ESTADO.listenersActivos = [];
  }

  /* ================================================================
     3. NAVEGACIÓN ENTRE PANTALLAS
     ================================================================ */
  const PANTALLAS_DASHBOARD_HIJO = ['pantalla-tareas-hijo', 'pantalla-banco-hijo', 'pantalla-objetivos-hijo'];
  const PANTALLAS_DASHBOARD_PADRE = ['pantalla-padre-inicio', 'pantalla-padre-tareas', 'pantalla-padre-aprobaciones', 'pantalla-padre-ajustes'];
  // Pantallas legales: se abren desde los formularios de registro, así que
  // al ir a ellas NO se limpia el formulario que el usuario estaba rellenando.
  const PANTALLAS_LEGALES = ['pantalla-privacidad', 'pantalla-terminos'];
  const PANTALLAS_SIN_ATRAS = ['pantalla-inicio', ...PANTALLAS_DASHBOARD_HIJO, ...PANTALLAS_DASHBOARD_PADRE];

  const FORMULARIOS_LIMPIAR_AL_SALIR = {
    'pantalla-registro-hijo': 'form-registro-hijo',
    'pantalla-registro-adulto': 'form-registro-adulto',
  };

  function limpiarFormularioDePantalla(idPantalla) {
    const pantalla = document.getElementById(idPantalla);
    if (!pantalla) return;

    const idFormulario = FORMULARIOS_LIMPIAR_AL_SALIR[idPantalla];
    if (idFormulario) {
      const formulario = document.getElementById(idFormulario);
      if (formulario) {
        formulario.reset();
        formulario.querySelectorAll('.campo-form.con-error').forEach((c) => c.classList.remove('con-error'));
        formulario.querySelectorAll('.campo-error').forEach((c) => c.classList.remove('campo-error'));
      }
    }

    // El selector de animal (esté donde esté) vuelve siempre al primero por defecto.
    const opciones = pantalla.querySelectorAll('.opcion-avatar-animal');
    if (opciones.length) opciones.forEach((o, i) => o.classList.toggle('seleccionado', i === 0));
  }

  function sonHermanas(a, b) {
    return (PANTALLAS_DASHBOARD_HIJO.includes(a) && PANTALLAS_DASHBOARD_HIJO.includes(b))
      || (PANTALLAS_DASHBOARD_PADRE.includes(a) && PANTALLAS_DASHBOARD_PADRE.includes(b));
  }

  function irAPantalla(idPantalla, opciones = {}) {
    const destino = document.getElementById(idPantalla);
    if (!destino || idPantalla === ESTADO.pantallaActual) return;

    const esVolver = !!opciones.esVolver;
    if (!esVolver && ESTADO.pantallaActual && !sonHermanas(idPantalla, ESTADO.pantallaActual)) {
      ESTADO.historial.push(ESTADO.pantallaActual);
    }

    if (ESTADO.pantallaActual && ESTADO.pantallaActual !== idPantalla && !PANTALLAS_LEGALES.includes(idPantalla)) {
      limpiarFormularioDePantalla(ESTADO.pantallaActual);
    }

    document.querySelectorAll('.pantalla.activa').forEach((el) => el.classList.remove('activa'));
    destino.classList.add('activa');
    ESTADO.pantallaActual = idPantalla;
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });

    actualizarNavInferior(idPantalla);
    actualizarBotonesAtras(idPantalla);
    if (history.replaceState) history.replaceState(null, '', `#${idPantalla}`);
  }

  function volverAtras() {
    let anterior = ESTADO.historial.pop();
    while (anterior === ESTADO.pantallaActual && ESTADO.historial.length) {
      anterior = ESTADO.historial.pop();
    }
    irAPantalla(anterior || 'pantalla-inicio', { esVolver: true });
  }

  function actualizarNavInferior(idPantalla) {
    // "Aprobar" ya no tiene su propio icono en la barra; cuelga de Ajustes.
    const idParaNav = idPantalla === 'pantalla-padre-aprobaciones' ? 'pantalla-padre-ajustes' : idPantalla;
    document.querySelectorAll('footer nav a').forEach((enlace) => {
      const objetivo = enlace.getAttribute('href')?.replace('#', '');
      enlace.classList.toggle('activo', objetivo === idParaNav);
    });
  }

  function actualizarBotonesAtras(idPantalla) {
    document.querySelectorAll('.btn-atras[data-accion="volver"]').forEach((boton) => {
      const pantallaPadre = boton.closest('.pantalla');
      if (pantallaPadre && pantallaPadre.id === idPantalla) {
        boton.style.visibility = PANTALLAS_SIN_ATRAS.includes(idPantalla) ? 'hidden' : 'visible';
      }
    });
  }

  // Cierra la sesión actual: limpia todos los listeners de Firestore en
  // curso y el estado local, y vuelve a la pantalla de inicio.
  // --- Notificaciones push ---
  // Pega aquí la dirección de tu Worker de Cloudflare.
  const WORKER_URL = 'https://familyneat.dorval-dev.workers.dev';

  // Si falla, la app sigue funcionando: solo se pierde el aviso.
  function avisarServidor(ref) {
    const [, familiaId, coleccion, id] = ref.path.split('/');
    firebase.auth().currentUser?.getIdToken()
      .then((token) => fetch(WORKER_URL, {
        method: 'POST', keepalive: true,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ familiaId, coleccion, id }),
      }))
      .catch((e) => console.warn('No se pudo enviar el aviso:', e));
  }

  const CLAVE_VAPID = 'BI1vv2Pn9M6A50h-q3SrOE8QVuuAOFHKr8svyauzrVrYhdl4gNxH-TE03qDkM4_vHX1KiUJeqP4KcGtbbadX0Yw';
  const CLAVE_TOKEN = 'familyneat_token_push';

  // App Android: el permiso y el identificador los gestiona la parte nativa.
  window.onTokenPush = async (token) => {
    if (!token || !ESTADO.familiaActual || !ESTADO.miembroActual) {
      perfilRegistrado = ''; // se reintentará
      return;
    }
    try {
      const familiaId = ESTADO.familiaActual.id;
      await db.collection('familias').doc(familiaId).collection('dispositivos').doc(token).set({
        miembroId: ESTADO.miembroActual.id,
        actualizadoEn: firebase.firestore.FieldValue.serverTimestamp(),
      });
      localStorage.setItem(CLAVE_TOKEN, JSON.stringify({ familiaId, token }));
    } catch (error) {
      console.error('No se pudieron activar los avisos:', error);
      perfilRegistrado = '';
    }
  };

  // En la app Android el móvil se registra solo al entrar en un perfil.
  let perfilRegistrado = '';
  if (window.AndroidBridge?.activarAvisos) {
    document.querySelectorAll('[data-accion="activar-avisos"]').forEach((b) => { b.style.display = 'none'; });
    setInterval(() => {
      const perfil = ESTADO.familiaActual && ESTADO.miembroActual
        ? `${ESTADO.familiaActual.id}/${ESTADO.miembroActual.id}` : '';
      if (perfil === perfilRegistrado) return;
      perfilRegistrado = perfil;
      if (perfil) window.AndroidBridge.activarAvisos();
    }, 3000);
  }

  async function activarAvisos() {
    if (window.AndroidBridge?.activarAvisos) {
      if (ESTADO.familiaActual && ESTADO.miembroActual) window.AndroidBridge.activarAvisos();
      return;
    }
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !firebase.messaging?.isSupported()) {
      mostrarToast('Este navegador no admite avisos. En iPhone, añade antes la app a la pantalla de inicio.', 'error');
      return;
    }
    if (!ESTADO.familiaActual || !ESTADO.miembroActual) return;
    if (await Notification.requestPermission() !== 'granted') {
      mostrarToast('Permiso denegado. Puedes cambiarlo en los ajustes del navegador.', 'error');
      return;
    }
    try {
      const serviceWorkerRegistration = await navigator.serviceWorker.ready;
      const token = await firebase.messaging().getToken({ vapidKey: CLAVE_VAPID, serviceWorkerRegistration });
      const familiaId = ESTADO.familiaActual.id;
      await db.collection('familias').doc(familiaId).collection('dispositivos').doc(token).set({
        miembroId: ESTADO.miembroActual.id,
        actualizadoEn: firebase.firestore.FieldValue.serverTimestamp(),
      });
      localStorage.setItem(CLAVE_TOKEN, JSON.stringify({ familiaId, token }));
      mostrarToast('Avisos activados en este dispositivo', 'exito');
    } catch (error) {
      console.error('No se pudieron activar los avisos:', error);
      mostrarToast('No se pudieron activar los avisos', 'error');
    }
  }

  // Al cerrar sesión, este móvil deja de recibir los avisos de ese perfil.
  function desactivarAvisos() {
    try {
      const guardado = JSON.parse(localStorage.getItem(CLAVE_TOKEN));
      if (!guardado) return;
      localStorage.removeItem(CLAVE_TOKEN);
      db.collection('familias').doc(guardado.familiaId).collection('dispositivos').doc(guardado.token)
        .delete().catch((e) => console.warn(e));
    } catch (e) { console.warn(e); }
  }

  document.addEventListener('click', (e) => {
    const boton = e.target.closest('[data-accion="activar-avisos"]');
    if (!boton) return;
    // Un <dialog> abierto tapa los mensajes: se cierra antes de avisar.
    boton.closest('dialog')?.close();
    activarAvisos();
  });

  function cerrarSesion() {
    desactivarAvisos();
    limpiarListeners();
    borrarSesionGuardada();
    // Vuelve a la pantalla de código desde cero: si se quedaba la lista de
    // perfiles de la sesión anterior, entrar fallaba al no haber familia.
    document.getElementById('paso-2')?.classList.remove('activo');
    document.getElementById('paso-1')?.classList.remove('oculto');
    const campoCodigo = document.getElementById('code-family-search');
    if (campoCodigo) campoCodigo.value = '';
    const grid = document.getElementById('grid-miembros');
    if (grid) grid.innerHTML = '';
    document.getElementById('modal-login')?.close();
    ESTADO.historial = [];
    ESTADO.perfilSeleccionado = null;
    automatizaciones = [];
    tareasVigiladas = [];
    aplicarEstancias([]);
    ESTADO.familiaActual = null;
    ESTADO.miembroActual = null;
    ESTADO.cuentaInfo = null;
    ESTADO.numMiembros = null;
    aplicarModoGestion('ambos');
    ESTADO.tareasFamiliaCache = [];
    ESTADO.hijosFamiliaCache = [];
    ESTADO.movimientosFamiliaCache = [];
    mostrarToast('Sesión cerrada', 'info');
    irAPantalla('pantalla-inicio');
  }

  function inicializarNavegacion() {
    document.body.addEventListener('click', (evento) => {
      const botonVolver = evento.target.closest('[data-accion="volver"]');
      if (botonVolver) {
        evento.preventDefault();
        volverAtras();
        return;
      }
      const disparador = evento.target.closest('[data-ir], a[href^="#pantalla-"]');
      if (!disparador) return;
      evento.preventDefault();
      const destino = disparador.dataset.ir || disparador.getAttribute('href').replace('#', '');
      irAPantalla(destino);
    });

    const inicial = window.location.hash.replace('#', '');
    irAPantalla(document.getElementById(inicial) ? inicial : 'pantalla-inicio');
  }

  /* ================================================================
     4. TOASTS
     ================================================================ */
  function mostrarToast(mensaje, tipo = 'info') {
    let region = document.getElementById('toast-region');
    if (!region) {
      region = document.createElement('div');
      region.id = 'toast-region';
      region.setAttribute('aria-live', 'polite');
      document.body.appendChild(region);
    }
    const toast = document.createElement('div');
    toast.className = `toast ${tipo === 'exito' ? 'exito' : tipo === 'error' ? 'error' : ''}`.trim();
    toast.textContent = mensaje;
    region.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('saliendo');
      setTimeout(() => toast.remove(), 220);
    }, 2800);
  }

  /* ================================================================
     5. VALIDACIÓN GENÉRICA DE FORMULARIOS
     ================================================================ */
  function validarFormulario(formulario) {
    let esValido = true;
    formulario.querySelectorAll('[required]').forEach((campo) => {
      const contenedor = campo.closest('.campo-form') || campo.parentElement;
      const valorValido = campo.checkValidity();
      if (!valorValido) esValido = false;
      if (contenedor && contenedor.classList.contains('campo-form')) {
        contenedor.classList.toggle('con-error', !valorValido);
        campo.classList.toggle('campo-error', !valorValido);
      }
    });
    return esValido;
  }

  function marcarCampoError(campo, esError) {
    const contenedor = campo.closest('.campo-form');
    if (contenedor) contenedor.classList.toggle('con-error', esError);
    campo.classList.toggle('campo-error', esError);
  }

  /* ================================================================
     6. ACCESO A FIRESTORE — familias y miembros
     ================================================================ */
  // Freno de intentos en este dispositivo. Solo disuade: la protección real
  // tiene que estar en el servidor (reglas de Firestore / App Check).
  function estadoBloqueo(clave) {
    try {
      const d = JSON.parse(localStorage.getItem(clave) || '{}');
      return { n: d.n || 0, hasta: d.hasta || 0 };
    } catch { return { n: 0, hasta: 0 }; }
  }
  function minutosBloqueado(clave) {
    const { hasta } = estadoBloqueo(clave);
    return hasta > Date.now() ? Math.ceil((hasta - Date.now()) / 60000) : 0;
  }
  function registrarFallo(clave, maximo, minutos) {
    const e = estadoBloqueo(clave);
    e.n += 1;
    if (e.n >= maximo) { e.hasta = Date.now() + minutos * 60000; e.n = 0; }
    try { localStorage.setItem(clave, JSON.stringify(e)); } catch { /* sin almacenamiento */ }
  }
  function limpiarFallos(clave) {
    try { localStorage.removeItem(clave); } catch { /* sin almacenamiento */ }
  }

  async function buscarFamiliaPorCodigo(codigo) {
    const resultado = await db.collection('familias').where('codigo', '==', codigo).limit(1).get();
    if (resultado.empty) return null;
    const doc = resultado.docs[0];
    return { id: doc.id, ...doc.data() };
  }

  // Modo de gestión de la familia: 'puntos' (solo puntos) o 'ambos' (dinero y puntos).
  // Los puntos siempre están activos; las familias antiguas con 'dinero' pasan a 'ambos'.
  // Se refleja en <body data-gestion="..."> y el CSS oculta lo que sobra.
  function aplicarModoGestion(modo) {
    const valido = modo === 'puntos' ? 'puntos' : 'ambos';
    document.body.dataset.gestion = valido;
    // Lo que queda oculto no debe sumar valores por defecto al crear tareas.
    const inputDinero = document.getElementById('dinero-nueva-tarea');
    if (inputDinero && valido === 'puntos') inputDinero.value = 0;
  }

  async function crearFamiliaConAdulto(nombreFamilia, modoGestion = 'ambos') {
    const datosAdulto = ESTADO.registroTemporalAdulto;
    if (!datosAdulto) throw new Error('Falta información del registro del adulto.');

    const codigo = await generarCodigoFamilia();
    const familiaRef = await db.collection('familias').add({
      nombre: nombreFamilia,
      codigo,
      modoGestion,
      creadaEn: firebase.firestore.FieldValue.serverTimestamp(),
    });

    const datosAuth = { authProvider: 'password', secretoHash: await hashTexto(datosAdulto.password) };

    const miembroRef = await familiaRef.collection('miembros').add({
      nombre: datosAdulto.nombre,
      rol: 'padre',
      ...datosAuth,
      aprobado: true,
      avatarColor: colorAleatorio(),
      ...(datosAdulto.avatarImagen ? { avatarImagen: datosAdulto.avatarImagen } : {}),
      saldoDinero: 0,
      saldoPuntos: 0,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });

    await guardarCuentaAdulto(familiaRef.id, miembroRef.id, datosAdulto.nombre);
    ESTADO.familiaActual = { id: familiaRef.id, nombre: nombreFamilia, codigo, modoGestion };
    aplicarModoGestion(modoGestion);
    ESTADO.miembroActual = { id: miembroRef.id, nombre: datosAdulto.nombre, rol: 'padre' };
    return codigo;
  }

  async function unirsePadreAFamilia(codigo) {
    const familia = await buscarFamiliaPorCodigo(codigo);
    if (!familia) return null;

    const datosAdulto = ESTADO.registroTemporalAdulto;
    const datosAuth = { authProvider: 'password', secretoHash: await hashTexto(datosAdulto.password) };

    const miembroRef = await db.collection('familias').doc(familia.id).collection('miembros').add({
      nombre: datosAdulto.nombre,
      rol: 'padre',
      ...datosAuth,
      aprobado: false,
      avatarColor: colorAleatorio(),
      ...(datosAdulto.avatarImagen ? { avatarImagen: datosAdulto.avatarImagen } : {}),
      saldoDinero: 0,
      saldoPuntos: 0,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });

    await guardarCuentaAdulto(familia.id, miembroRef.id, datosAdulto.nombre);
    return { familiaId: familia.id, miembroId: miembroRef.id };
  }

  async function registrarHijo(nombre, pin, codigo, avatarEmoji) {
    const familia = await buscarFamiliaPorCodigo(codigo);
    if (!familia) return null;

    const secretoHash = await hashTexto(pin);
    const familiaRef = db.collection('familias').doc(familia.id);
    const miembroRef = await familiaRef.collection('miembros').add({
      nombre,
      rol: 'hijo',
      secretoHash,
      aprobado: false,
      avatarEmoji: avatarEmoji || '🐶',
      avatarColor: colorAleatorio(),
      saldoDinero: 0,
      saldoPuntos: 0,
      puntosSemana: 0,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });

    // Si el aviso falla, la solicitud sigue adelante igualmente.
    familiaRef.collection('notificaciones').add({
      tipo: 'hijo-nuevo',
      texto: `${nombre} quiere unirse a la familia. Revísalo en Gestión de la familia.`,
      leida: false,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    }).then(avisarServidor).catch((e) => console.warn(e));

    return { familiaId: familia.id, miembroId: miembroRef.id };
  }

  // Añade un hijo directamente a la familia del padre que tiene la sesión
  // abierta, sin pasar por el código de familia ni por la pantalla de
  // aprobación: lo crea el propio padre, así que se guarda ya aprobado.
  // Pensado para hijos sin tablet/móvil propio: no tiene PIN. Lo crea el hijo
  // cuando, ya con dispositivo, solicita acceso y un adulto se lo concede.
  async function registrarHijoSinDispositivo(nombre, avatarEmoji) {
    const miembroRef = await refFamilia().collection('miembros').add({
      nombre,
      rol: 'hijo',
      aprobado: true,
      sinDispositivo: true,
      avatarEmoji: avatarEmoji || '🐶',
      avatarColor: colorAleatorio(),
      saldoDinero: 0,
      saldoPuntos: 0,
      puntosSemana: 0,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });
    return { miembroId: miembroRef.id };
  }

  async function cargarMiembros(familiaId) {
    const snapshot = await db.collection('familias').doc(familiaId).collection('miembros')
      .where('aprobado', '==', true).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  }

  /* ================================================================
     7. ACCIONES SOBRE TAREAS / SALDO
     ================================================================ */
  function refFamilia() {
    return db.collection('familias').doc(ESTADO.familiaActual.id);
  }

  async function crearTareaNueva(datos) {
    const ref = await refFamilia().collection('tareas').add({
      ...datos,
      estado: 'pendiente',
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });
    avisarServidor(ref);
  }

  // Marca la tarea y avisa a los padres en la misma transacción. El aviso usa
  // un id fijo por tarea: si se reenvía, se actualiza en vez de duplicarse.
  async function marcarTareaComoHecha(tareaId) {
    const tareaRef = refFamilia().collection('tareas').doc(tareaId);
    const avisoRef = refFamilia().collection('notificaciones').doc(`revision_${tareaId}`);
    await db.runTransaction(async (tx) => {
      const doc = await tx.get(tareaRef);
      if (!doc.exists) throw new Error('La tarea ya no existe.');
      const tarea = doc.data();
      if (tarea.estado !== 'pendiente') return; // ya enviada o resuelta
      tx.update(tareaRef, { estado: 'revision', push: 'revision' });
      tx.set(avisoRef, {
        tipo: 'tarea-revision',
        texto: `${tarea.miembroNombre || 'Tu hijo/a'} ha completado «${tarea.titulo}». Revísala.`,
        miembroId: tarea.miembroId || '',
        tareaId,
        leida: false,
        creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
      });
    });
    avisarServidor(avisoRef);
  }

  async function reintentarTarea(tareaId) {
    await refFamilia().collection('tareas').doc(tareaId).update({ estado: 'pendiente' });
  }

  // Al aprobar: la tarea se borra de la lista activa y se archiva en
  // "tareas_completadas" (para el exportar), y se actualiza el saldo.
  // Lee la tarea directamente de Firestore (en vez de fiarse de la caché
  // local) para que, si algo falla (permisos, tarea ya resuelta, etc.),
  // se lance un error real y el botón que llama a esta función pueda
  // mostrar un toast de error, en lugar de quedarse en silencio.
  async function resolverTarea(tareaId, aprobar) {
    const tareaRef = refFamilia().collection('tareas').doc(tareaId);
    const tareaSnap = await tareaRef.get();

    if (!tareaSnap.exists) {
      throw new Error('La tarea ya no existe (puede que ya se haya resuelto).');
    }
    const tarea = { id: tareaSnap.id, ...tareaSnap.data() };

    if (!aprobar) {
      await tareaRef.update({ estado: 'rechazada' });
      avisarServidor(tareaRef);
      return;
    }

    const miembroRef = refFamilia().collection('miembros').doc(tarea.miembroId);
    const movRef = refFamilia().collection('movimientos').doc();
    const completadaRef = refFamilia().collection('tareas_completadas').doc(tareaId);

    const lote = db.batch();
    lote.delete(tareaRef);
    lote.set(completadaRef, {
      titulo: tarea.titulo,
      estancia: tarea.estancia,
      miembroId: tarea.miembroId,
      miembroNombre: tarea.miembroNombre || '',
      dinero: tarea.dinero || 0,
      ...(tarea.extra ? { extra: tarea.extra } : {}),
      puntos: tarea.puntos || 0,
      fecha: tarea.fecha || '',
      hora: tarea.hora || '',
      estado: 'aprobada',
      aprobadaEn: firebase.firestore.FieldValue.serverTimestamp(),
    });
    // Un extra "con la paga" se apunta como pendiente en vez de ir al saldo.
    const aLaPaga = tarea.extra === 'paga';
    lote.update(miembroRef, {
      saldoDinero: firebase.firestore.FieldValue.increment(aLaPaga ? 0 : (tarea.dinero || 0)),
      ...(aLaPaga ? { pagaExtras: firebase.firestore.FieldValue.increment(tarea.dinero || 0) } : {}),
      saldoPuntos: firebase.firestore.FieldValue.increment(tarea.puntos || 0),
      // Puntos de la semana en curso: es el campo que alimenta el Ranking
      // Semanal y se reinicia a 0 automáticamente cada lunes (ver
      // comprobarYReiniciarRankingSemanal).
      puntosSemana: firebase.firestore.FieldValue.increment(tarea.puntos || 0),
    });
    // El pago extra va en su propio movimiento: la lista solo muestra
    // puntos o dinero, y así no se oculta el importe.
    if (tarea.extra === 'puntual') {
      lote.set(refFamilia().collection('movimientos').doc(), {
        miembroId: tarea.miembroId,
        texto: `Pago extra: ${tarea.titulo}`,
        importe: tarea.dinero || 0,
        creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
      });
    }
    if (!tarea.extra || tarea.puntos) {
      lote.set(movRef, {
        miembroId: tarea.miembroId,
        texto: aLaPaga ? `${tarea.titulo} (${formatearDinero(tarea.dinero)} en la próxima paga)` : tarea.titulo,
        importe: tarea.extra ? 0 : (tarea.dinero || 0),
        puntos: tarea.puntos || 0,
        creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
      });
    }
    await lote.commit();
    avisarServidor(completadaRef);
  }

  async function aprobarHijo(miembroId) {
    await refFamilia().collection('miembros').doc(miembroId).update({ aprobado: true });
  }

  async function rechazarHijo(miembroId) {
    await refFamilia().collection('miembros').doc(miembroId).delete();
  }

  // Quita a un miembro ya aprobado (padre o hijo) de la familia, desde la
  // lista "Tu familia" de la pantalla de Aprobaciones. Es una acción
  // destructiva: borra el documento del miembro (tareas, saldo, objetivos
  // asociados a su miembroId dejan de estar vinculados a ningún perfil).
  async function eliminarMiembroDeFamilia(miembroId) {
    await refFamilia().collection('miembros').doc(miembroId).delete();
  }

  async function crearObjetivoNuevo(nombre, total) {
    await refFamilia().collection('objetivos').add({
      miembroId: ESTADO.miembroActual.id,
      nombre,
      total,
      actual: 0,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });
  }

  // Ajuste manual de saldo hecho por un padre (botones +/- en la tarjeta
  // del hijo). Queda registrado como un movimiento normal, tanto si es
  // dinero como si son Neats (puntos).
  async function ajustarSaldoHijo(miembroId, tipo, signo, importe) {
    const campoSaldo = tipo === 'dinero' ? 'saldoDinero' : 'saldoPuntos';
    const cantidad = signo * Math.abs(importe);
    const miembroRef = refFamilia().collection('miembros').doc(miembroId);
    const movRef = refFamilia().collection('movimientos').doc();

    const lote = db.batch();
    lote.update(miembroRef, {
      [campoSaldo]: firebase.firestore.FieldValue.increment(cantidad),
      // Los ajustes manuales de puntos también cuentan para el Ranking Semanal.
      ...(tipo === 'puntos' ? { puntosSemana: firebase.firestore.FieldValue.increment(cantidad) } : {}),
    });
    lote.set(movRef, {
      miembroId,
      texto: signo > 0
        ? (tipo === 'dinero' ? 'Ajuste manual (bonus)' : 'Ajuste manual (bonus Neats)')
        : (tipo === 'dinero' ? 'Ajuste manual (descuento)' : 'Ajuste manual (descuento Neats)'),
      importe: tipo === 'dinero' ? cantidad : 0,
      puntos: tipo === 'puntos' ? cantidad : 0,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });
    await lote.commit();
  }

  // Añadir dinero a un objetivo de ahorro: se descuenta del saldo del hijo
  // y se suma al progreso ("actual") del objetivo, dejando constancia en
  // los movimientos.
  async function aportarAObjetivo(objetivoId, nombreObjetivo, importe) {
    const miembroRef = refFamilia().collection('miembros').doc(ESTADO.miembroActual.id);
    const objetivoRef = refFamilia().collection('objetivos').doc(objetivoId);
    const movRef = refFamilia().collection('movimientos').doc();

    const miembroDoc = await miembroRef.get();
    const saldoActual = (miembroDoc.data() || {}).saldoDinero || 0;
    if (importe > saldoActual) {
      const error = new Error('Saldo insuficiente');
      error.codigo = 'SALDO_INSUFICIENTE';
      throw error;
    }

    const lote = db.batch();
    lote.update(miembroRef, { saldoDinero: firebase.firestore.FieldValue.increment(-importe) });
    lote.update(objetivoRef, { actual: firebase.firestore.FieldValue.increment(importe) });
    lote.set(movRef, {
      miembroId: ESTADO.miembroActual.id,
      texto: `Ahorro para ${nombreObjetivo}`,
      importe: -importe,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });
    await lote.commit();
  }

  // Elimina un objetivo. Si tenía dinero ahorrado, se lo devuelve al saldo
  // del hijo (queda registrado como un movimiento), para que ese dinero
  // no desaparezca sin más.
  async function borrarObjetivo(objetivoId, importeARestituir) {
    const objetivoRef = refFamilia().collection('objetivos').doc(objetivoId);
    const lote = db.batch();
    lote.delete(objetivoRef);

    if (importeARestituir > 0) {
      const miembroRef = refFamilia().collection('miembros').doc(ESTADO.miembroActual.id);
      const movRef = refFamilia().collection('movimientos').doc();
      lote.update(miembroRef, { saldoDinero: firebase.firestore.FieldValue.increment(importeARestituir) });
      lote.set(movRef, {
        miembroId: ESTADO.miembroActual.id,
        texto: 'Objetivo eliminado (dinero devuelto)',
        importe: importeARestituir,
        creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
      });
    }
    await lote.commit();
  }

  /* ================================================================
     7.1 EXPORTAR TAREAS COMPLETADAS (CSV descargable)
     ================================================================ */
  function escaparCSV(valor) {
    const texto = String(valor ?? '');
    if (/[",\n;]/.test(texto)) return `"${texto.replace(/"/g, '""')}"`;
    return texto;
  }

  async function exportarTareasCompletadas(miembroId) {
    if (!ESTADO.familiaActual) return;
    try {
      let consulta = refFamilia().collection('tareas_completadas');
      if (miembroId) consulta = consulta.where('miembroId', '==', miembroId);
      // Sin orderBy en el servidor (exigiría un índice compuesto): se ordena aquí.
      const snapshot = await consulta.get();
      const ordenadas = snapshot.docs.slice().sort((a, b) =>
        (b.data().aprobadaEn?.toMillis?.() || 0) - (a.data().aprobadaEn?.toMillis?.() || 0));
      if (snapshot.empty) {
        mostrarToast('Todavía no hay tareas realizadas para descargar', 'info');
        return;
      }

      try {
        await cargarGeneradorPdf();
      } catch {
        mostrarToast('No se pudo cargar el generador de PDF. Revisa tu conexión.', 'error');
        return;
      }
      // El PDF usa tipografía estándar: se quitan emojis y símbolos que no sabría dibujar.
      const limpio = (v) => String(v ?? '').replace(/[^\u0020-\u007E\u00A0-\u00FF\u20AC]/g, '').trim();
      const filas = ordenadas.map((doc) => {
        const t = doc.data();
        const aprobada = t.aprobadaEn?.toDate ? t.aprobadaEn.toDate().toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '';
        return [
          limpio(t.titulo), limpio(etiquetaEstancia(t.estancia)), limpio(t.miembroNombre),
          formatearDinero(t.dinero), String(t.puntos || 0), limpio(t.fecha), aprobada,
        ];
      });
      const totalDinero = ordenadas.reduce((a, d) => a + Number(d.data().dinero || 0), 0);
      const totalPuntos = ordenadas.reduce((a, d) => a + Number(d.data().puntos || 0), 0);

      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const ancho = pdf.internal.pageSize.getWidth();
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(20);
      pdf.setTextColor(23, 51, 46);
      pdf.text('Tareas realizadas', 14, 18);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(10);
      pdf.setTextColor(90, 110, 105);
      const quien = miembroId ? ` · ${limpio(ordenadas[0].data().miembroNombre)}` : '';
      pdf.text(`${limpio(ESTADO.familiaActual.nombre)}${quien} · Generado el ${new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}`, 14, 25);
      const sinDinero = document.body.dataset.gestion === 'puntos';
      pdf.text(`${filas.length} tareas · ${sinDinero ? '' : `${formatearDinero(totalDinero)} · `}${totalPuntos} puntos`, 14, 31);

      pdf.autoTable({
        startY: 36,
        head: [['Tarea', 'Estancia', 'Miembro', 'Dinero', 'Puntos', 'Fecha límite', 'Aprobada el'].filter((_, i) => !(sinDinero && i === 3))],
        body: filas.map((fila) => fila.filter((_, i) => !(sinDinero && i === 3))),
        foot: [['Total', '', '', formatearDinero(totalDinero), String(totalPuntos), '', ''].filter((_, i) => !(sinDinero && i === 3))],
        showFoot: 'lastPage',
        theme: 'striped',
        styles: { font: 'helvetica', fontSize: 9.5, cellPadding: 2.6, textColor: [23, 51, 46], overflow: 'linebreak' },
        headStyles: { fillColor: [0, 201, 167], textColor: 255, fontStyle: 'bold' },
        footStyles: { fillColor: [233, 250, 246], textColor: [23, 51, 46], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [246, 251, 249] },
        columnStyles: { 0: { cellWidth: 70 }, 3: { halign: 'right' }, ...(sinDinero ? {} : { 4: { halign: 'right' } }) },
        didParseCell: (d) => { if (d.section !== 'body' && (d.column.index === 3 || (!sinDinero && d.column.index === 4))) d.cell.styles.halign = 'right'; },
        margin: { left: 14, right: 14, bottom: 14 },
        didDrawPage: () => {
          pdf.setFontSize(8);
          pdf.setTextColor(140, 150, 148);
          pdf.text('Family Neat', 14, pdf.internal.pageSize.getHeight() - 7);
          pdf.text(`Página ${pdf.internal.getNumberOfPages()}`, ancho - 14, pdf.internal.pageSize.getHeight() - 7, { align: 'right' });
        },
      });

      const nombreArchivo = `tareas-realizadas-${new Date().toISOString().slice(0, 10)}.pdf`;
      const blob = pdf.output('blob');
      // En la app Android, el WebView no descarga blobs: el PDF lo guarda la parte nativa.
      if (window.AndroidBridge?.guardarPdf) {
        window.AndroidBridge.guardarPdf(pdf.output('datauristring').split(',')[1], nombreArchivo);
        return;
      }

      // En móvil (y en apps que no descargan enlaces) se usa el menú de compartir.
      const archivo = typeof File === 'function' ? new File([blob], nombreArchivo, { type: 'application/pdf' }) : null;
      if (archivo && navigator.canShare?.({ files: [archivo] }) && window.matchMedia('(pointer:coarse)').matches) {
        try {
          await navigator.share({ files: [archivo], title: 'Tareas realizadas' });
          return;
        } catch (e) {
          if (e.name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = nombreArchivo;
      enlace.rel = 'noopener';
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);

      mostrarToast('¡Descarga lista!', 'exito');
    } catch (error) {
      console.error(error);
      mostrarToast('No se pudo generar la descarga. Inténtalo de nuevo.', 'error');
    }
  }

  /* ================================================================
     8. RENDERIZADO — VISTA HIJO
     ================================================================ */
  function ponerNombreEnCabeceras(selectorPantallas, nombre) {
    selectorPantallas.forEach((id) => {
      const nombreEl = document.querySelector(`#${id} .header-contenido .nombre-header`);
      if (nombreEl) nombreEl.textContent = nombre;
    });
  }

  function cargarScriptExterno(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
      document.head.appendChild(s);
    });
  }
  let promesaPdf = null;
  // jsPDF solo se descarga la primera vez que se exporta un PDF.
  function cargarGeneradorPdf() {
    if (window.jspdf?.jsPDF) return Promise.resolve();
    if (!promesaPdf) {
      promesaPdf = cargarScriptExterno('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js')
        .then(() => cargarScriptExterno('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js'))
        .catch((e) => { promesaPdf = null; throw e; });
    }
    return promesaPdf;
  }

  function estaVencida(t) {
    if (t.fueraDePlazo || (t.estado !== 'pendiente' && t.estado !== 'rechazada')) return false;
    const limite = limiteDeTarea(t);
    return !!limite && limite < new Date();
  }

  function renderizarTareasHijo(todas) {
    const docs = todas.filter((t) => !t.ocultaHijo);
    const contenedor = document.querySelector('#pantalla-tareas-hijo .tareas');
    const contador = document.querySelector('#pantalla-tareas-hijo .contador-tareas');
    if (!contenedor) return;

    const total = docs.length;
    if (contador) contador.textContent = total === 1 ? '1 tarea' : `${total} tareas`;

    if (total === 0) {
      contenedor.innerHTML = `<div class="estado-vacio"><span class="emoji-vacio">🧹</span><p>Todavía no tienes tareas asignadas.</p></div>`;
      return;
    }

    const leyenda = `<div class="leyenda-estancias">${Object.entries(ESTANCIA_LABEL).map(([clave, etiqueta]) => `<span class="chip-estancia" data-estancia="${clave}">■ ${escaparHTML(etiqueta)}</span>`).join('')}</div>`;

    contenedor.innerHTML = leyenda + docs.map((t) => {
      const info = ESTADO_LABEL[t.estado] || ESTADO_LABEL.pendiente;
      let accion = '';
      if (t.estado === 'pendiente') accion = `<button class="btn-accion-hijo" type="button" data-accion="marcar-hecha" data-id="${t.id}">Marcar como hecha</button>`;
      else if (t.estado === 'rechazada') accion = `<button class="btn-accion-hijo" type="button" data-accion="reintentar" data-id="${t.id}">Reintentar</button>`;

      if (t.cerrada) accion = '';
      let vencida = '';
      if (estaVencida(t)) {
        vencida = '<span class="estado estado-rechazada">⏰ Tarea vencida</span>';
        accion = '<p class="aviso-plazo">⚠️ Plazo finalizado: pide a tu padre o madre que revise la app.</p>';
      }

      return `
        <div class="tarjeta-tarea" data-estancia="${t.estancia}">
          <div class="tarea-cabecera">
            <strong>${t.titulo}</strong>
            <span class="separador">|</span>
            ${renderizarFechaHora(t)}
            ${vencida || `<span class="estado ${info.clase}">${info.texto}</span>`}
          </div>
          <div class="tarea-detalles">
            <span class="dato"><span class="figura cuadrado">■</span> ${escaparHTML(etiquetaEstancia(t.estancia))}</span>
            <span class="dato" data-saldo="dinero"><span class="figura circulo">●</span> ${textoDineroTarea(t)}</span>
            <span class="dato"><span class="figura triangulo">▲</span> +${t.puntos || 0} Pts</span>
          </div>
          <div class="fila-botones">${accion}</div>
        </div>`;
    }).join('');
  }

  // Renderiza los movimientos de un hijo (pantalla "Mi Banco"). Soporta
  // tanto movimientos de dinero como de puntos (Neats): si el movimiento
  // trae "puntos" distinto de 0, se muestra en Pts; si no, se muestra
  // como importe en euros.
  function renderizarMovimientos(docs) {
    const lista = document.querySelector('#pantalla-banco-hijo ul');
    if (!lista) return;
    if (docs.length === 0) {
      lista.innerHTML = `<li style="justify-content:center; color:var(--color-ink-faint);">Aún no hay movimientos</li>`;
      return;
    }
    lista.innerHTML = docs.map((m) => {
      const esPuntos = !!m.puntos;
      const valor = esPuntos ? m.puntos : (m.importe || 0);
      const positivo = valor >= 0;
      const signo = positivo ? '+' : '';
      const texto = esPuntos ? `${signo}${valor} Pts` : `${signo}${formatearDinero(valor)}`;
      return `<li ${esPuntos ? '' : 'data-saldo="dinero"'}><span>${m.texto}</span><span class="importe ${positivo ? 'positivo' : 'negativo'}">${texto}</span></li>`;
    }).join('');
  }

  // Con un solo hijo en la familia todavía no hay "ranking" real: se
  // muestra como un reto personal. En cuanto entra un segundo hijo, el
  // listener en tiempo real vuelve a llamar a esta función y pasa al
  // ranking normal, con avatar de cada uno. Se usa tanto en el panel del
  // hijo ("Mi Banco") como en el del padre (ver renderizarRankingPadreInicio).
  function pintarListaRanking(lista, docs, vistaPadre = false) {
    if (!lista) return;

    if (docs.length === 0) {
      lista.innerHTML = '';
      return;
    }

    if (docs.length === 1) {
      const persona = docs[0];
      lista.innerHTML = `
        <li>
          <span class="puesto">🏆</span>
          ${avatarHTML(persona, 'avatar-ranking')}
          <span class="nombre-ranking">${vistaPadre ? persona.nombre : 'Tu marca esta semana'}</span>
          <span class="puntos-ranking">${persona.puntosSemana || 0} Pts</span>
        </li>`;
      return;
    }

    lista.innerHTML = docs.map((persona, indice) => `
      <li>
        <span class="puesto">${indice + 1}</span>
        ${avatarHTML(persona, 'avatar-ranking')}
        <span class="nombre-ranking">${persona.nombre}</span>
        <span class="puntos-ranking">${persona.puntosSemana || 0} Pts</span>
      </li>`).join('');
  }

  function renderizarRanking(docs) {
    pintarListaRanking(document.querySelector('#pantalla-banco-hijo ol'), docs);
  }

  // Ranking semanal en el inicio del padre: se muestra siempre, tengan o
  // no los hijos su propio móvil/tablet.
  function renderizarRankingPadreInicio(hijosAprobados) {
    const lista = document.getElementById('ranking-padre-inicio');
    if (!lista) return;
    if (!hijosAprobados.length) {
      lista.innerHTML = '<li style="justify-content:center;">Aún no hay hijos en el ranking</li>';
      return;
    }
    const ordenados = [...hijosAprobados].sort((a, b) => (b.puntosSemana || 0) - (a.puntosSemana || 0));
    pintarListaRanking(lista, ordenados, true);
  }

  // Muestra (o esconde) el aviso de la recompensa semanal configurada por
  // los padres en Ajustes, justo encima del Ranking Semanal del hijo.
  function renderizarRecompensaSemanal(datosFamilia) {
    const aviso = document.getElementById('texto-recompensa-hijo');
    if (!aviso) return;
    const recompensa = (datosFamilia.recompensaSemanal || '').trim();
    if (!recompensa) {
      aviso.style.display = 'none';
      return;
    }
    aviso.querySelector('strong').textContent = recompensa;
    aviso.style.display = 'flex';
  }

  function renderizarSaldos(miembro) {
    const columnas = document.querySelectorAll('#pantalla-banco-hijo .columna-saldo .valor');
    if (columnas[0]) columnas[0].textContent = formatearDinero(miembro.saldoDinero);
    if (columnas[1]) columnas[1].textContent = `${miembro.saldoPuntos || 0} Pts`;
  }

 function renderizarObjetivos(docs) {
    const contenedor = document.querySelector('#pantalla-objetivos-hijo .objetives');
    const contador = document.querySelector('.contador-objetivos');
    if (!contenedor) return;
    if (contador) contador.textContent = `${docs.length}`;

    if (docs.length === 0) {
      contenedor.innerHTML = `<div class="estado-vacio"><span class="emoji-vacio">🎯</span><p>Añade tu primer objetivo de ahorro.</p></div>`;
      return;
    }

    const escapar = (texto) => String(texto || '').replace(/"/g, '&quot;');

    contenedor.innerHTML = docs.map((obj) => {
      const porcentaje = obj.total ? Math.round((obj.actual / obj.total) * 100) : 0;
      const conseguido = obj.total && obj.actual >= obj.total;
      const nombreSeguro = escapar(obj.nombre);
      const botonAnadir = conseguido
        ? ''
        : `<button type="button" class="btn-anadir-objetivo" data-accion="aportar-objetivo" data-id="${obj.id}" data-nombre="${nombreSeguro}">💶 Añadir dinero</button>`;
      return `
        <div class="objetivo-card">
          <div class="name-price">
            <h3>${obj.nombre}</h3>
            <span class="separador">||</span>
            <span class="precio">${formatearDinero(obj.total)}</span>
            <button type="button" class="btn-eliminar-objetivo" data-accion="eliminar-objetivo"
                    data-id="${obj.id}" data-nombre="${nombreSeguro}" data-actual="${obj.actual || 0}"
                    aria-label="Eliminar objetivo ${nombreSeguro}" title="Eliminar objetivo">🗑️</button>
          </div>
          <progress value="${obj.actual}" max="${obj.total || 1}"></progress>
          <div class="objetivo-progreso-texto">
            <span>${formatearDinero(obj.actual)} ahorrados</span>
            <span>${porcentaje}%</span>
          </div>
          ${botonAnadir}
        </div>`;
    }).join('');
  }

    /* ================================================================
     9. RENDERIZADO — VISTA PADRE
     ================================================================ */
  function renderizarHijosInicio(hijosAprobados) {
    const contenedor = document.getElementById('lista-hijos-inicio');
    if (!contenedor) return;
    if (hijosAprobados.length === 0) {
      contenedor.innerHTML = `<div class="estado-vacio"><span class="emoji-vacio">👨‍👩‍👧‍👦</span><p>Aún no hay hijos en tu familia. Comparte el código de arriba para que se unan.</p></div>`;
      return;
    }
    contenedor.innerHTML = hijosAprobados.map((h) => {
      const pendientes = ESTADO.tareasFamiliaCache.filter((t) => t.miembroId === h.id && !t.cerrada && t.estado !== 'rechazada').length;
      return `
      <div class="tarjeta-hijo" data-id="${h.id}" data-nombre="${h.nombre}" role="button" tabindex="0" aria-label="Ver tareas pendientes de ${h.nombre}">
        ${avatarHTML(h)}
        <div class="info-hijo">
          <strong>${h.nombre}</strong>
          ${h.sinDispositivo ? '<span class="etiqueta-sin-dispositivo">📵 Sin dispositivo</span>' : ''}
          <div class="cifras-hijo">
            <span data-saldo="dinero">💶 ${formatearDinero(h.saldoDinero)}</span>
            <span>⭐ ${h.saldoPuntos || 0} Pts</span>
          </div>
          ${pendientes > 0 ? `<span class="etiqueta-pendientes-hijo">📋 ${pendientes} pendiente${pendientes === 1 ? '' : 's'}</span>` : ''}
        </div>
        <div class="acciones-saldo-hijo">
          <button class="btn-ajuste-saldo sumar" type="button" data-accion="ajustar-saldo" data-id="${h.id}" data-nombre="${h.nombre}" aria-label="Sumar saldo a ${h.nombre}">+</button>
          <button class="btn-ajuste-saldo restar" type="button" data-accion="ajustar-saldo" data-id="${h.id}" data-nombre="${h.nombre}" aria-label="Restar saldo a ${h.nombre}">−</button>
        </div>
      </div>`;
    }).join('');
  }

  // Lista de TODOS los miembros aprobados de la familia (padres e hijos),
  // usada en la pantalla de Aprobaciones. En vez de los botones +/- para
  // ajustar saldo, cada tarjeta lleva un único botón con un emoji para
  // quitar a esa persona de la familia.
  function renderizarFamiliaCompleta(miembrosAprobados) {
    const contenedor = document.getElementById('lista-familia-aprobaciones');
    if (!contenedor) return;

    if (miembrosAprobados.length === 0) {
      contenedor.innerHTML = `<div class="estado-vacio"><span class="emoji-vacio">👨‍👩‍👧‍👦</span><p>Aún no hay miembros en tu familia.</p></div>`;
      return;
    }

    contenedor.innerHTML = miembrosAprobados.map((m) => {
      const nombreSeguro = escaparHTML(m.nombre);
      const esYoMismo = ESTADO.miembroActual && m.id === ESTADO.miembroActual.id;
      return `
      <div class="tarjeta-hijo">
        ${avatarHTML(m)}
        <div class="info-hijo">
          <strong>${nombreSeguro}</strong>
          <span class="rol-perfil">${m.rol === 'padre' ? 'Padre/Madre' : 'Hijo/a'}</span>
        </div>
        ${esYoMismo ? '' : `<button class="btn-quitar-miembro" type="button" data-accion="eliminar-miembro" data-id="${m.id}" data-nombre="${nombreSeguro}" aria-label="Quitar a ${nombreSeguro} de la familia" title="Quitar de la familia">🚫</button>`}
      </div>`;
    }).join('');
  }

  // Renderiza en el inicio del padre los pagos que sus hijos le han hecho
  // a él (transferencias de hijo a padre), y NADA MÁS: ni cobros de
  // tareas, ni ajustes manuales de saldo, ni ahorro en objetivos.
  //
  // Cada transferencia genera DOS documentos en Firestore (uno por cada
  // miembro implicado: uno en negativo para quien envía, otro en positivo
  // para quien recibe). Aquí nos quedamos SOLO con el lado del padre (el
  // documento en positivo, el dinero recibido) de esos pagos hijo→padre;
  // el resto de movimientos de la familia se descarta.
  function renderizarMovimientosPadre() {
    const lista = document.getElementById('lista-movimientos-padre-inicio');
    if (!lista) return;

    const idsHijos = new Set(ESTADO.hijosFamiliaCache.map((h) => h.id));

    const movimientosRelevantes = ESTADO.movimientosFamiliaCache
      .filter((m) => m.esPagoHijoPadre && !idsHijos.has(m.miembroId) && (m.puntos || document.body.dataset.gestion !== 'puntos'))
      .slice(0, 10);

    if (movimientosRelevantes.length === 0) {
      lista.innerHTML = `<li style="justify-content:center; color:var(--color-ink-faint);">Todavía no has recibido ningún pago de tus hijos</li>`;
      return;
    }

    lista.innerHTML = movimientosRelevantes.map((m) => {
      // Estos son siempre pagos recibidos: el nombre de quien lo envió
      // se guarda en miembroNombreOrigen al crear la transferencia.
      const nombreMostrado = m.miembroNombreOrigen || '';
      const esPuntos = !!m.puntos;
      const valor = esPuntos ? m.puntos : (m.importe || 0);
      const positivo = valor >= 0;
      const signo = positivo ? '+' : '';
      const valorTexto = esPuntos ? `${signo}${valor} Pts` : `${signo}${formatearDinero(valor)}`;
      const fecha = m.creadoEn && m.creadoEn.toDate ? m.creadoEn.toDate().toLocaleDateString('es-ES') : '';
      return `
        <li>
          <div class="texto-mov">
            <strong>${nombreMostrado ? nombreMostrado + ' — ' : ''}${m.texto}</strong>
            <span class="fecha-mov">${fecha}</span>
          </div>
          <span class="importe" style="color:${positivo ? 'var(--color-success)' : 'var(--color-danger)'}">${valorTexto}</span>
        </li>`;
    }).join('');
  }

  // Refleja en la tarjeta "Modo de pago" de Ajustes el valor guardado en
  // Firestore: qué chip está activo, si se muestran los campos de la paga
  // fija, y los valores de importe/frecuencia.
  function aplicarModoPagoUI(modo) {
    document.querySelectorAll('#selector-modo-pago .chip-tipo').forEach((chip) => {
      chip.classList.toggle('activo', chip.dataset.modo === modo);
    });
    const camposPagaFija = document.getElementById('campos-paga-fija');
    if (camposPagaFija) camposPagaFija.style.display = modo === 'paga' ? 'block' : 'none';
  }

  // Cuando la familia paga con "Paga fija", el dinero de cada tarea ya no
  // se define tarea a tarea: se sustituye el campo numérico por un aviso,
  // y solo quedan los puntos como recompensa configurable por tarea.
  function actualizarCampoDineroNuevaTarea() {
    const esPaga = ESTADO.familiaActual?.modoPago === 'paga';
    const campoDinero = document.getElementById('campo-dinero-nueva-tarea');
    const campoPagaInfo = document.getElementById('campo-paga-nueva-tarea');
    const inputDinero = document.getElementById('dinero-nueva-tarea');
    if (campoDinero) campoDinero.style.display = esPaga ? 'none' : 'block';
    if (campoPagaInfo) campoPagaInfo.style.display = esPaga ? 'block' : 'none';
    if (inputDinero) inputDinero.required = !esPaga;

    const admiteExtra = usaPagaFija();
    const extra = document.getElementById('extra-nueva-tarea');
    if (!admiteExtra && extra) extra.checked = false;
    const activo = !!extra?.checked;
    document.getElementById('campos-extra-tarea').hidden = !admiteExtra;
    document.getElementById('detalle-extra-tarea').hidden = !activo;
    document.getElementById('importe-extra-tarea').required = activo;
    if (campoPagaInfo && activo) campoPagaInfo.style.display = 'none';
  }

  function renderizarAprobaciones(hijosPendientes) {
    const contenedor = document.getElementById('lista-aprobaciones');
    const banner = document.getElementById('banner-aprobaciones');
    const contadorBanner = document.getElementById('contador-aprobaciones-pendientes');
    const contadorAjustes = document.getElementById('contador-aprobaciones-pendientes-ajustes');

    if (banner) banner.style.display = hijosPendientes.length ? 'flex' : 'none';
    if (contadorBanner) contadorBanner.textContent = String(hijosPendientes.length);
    if (contadorAjustes) contadorAjustes.textContent = String(hijosPendientes.length);
    if (!contenedor) return;

    if (hijosPendientes.length === 0) {
      contenedor.innerHTML = `<div class="estado-vacio"><span class="emoji-vacio">🎉</span><p>No tienes solicitudes pendientes.</p></div>`;
      return;
    }

    contenedor.innerHTML = hijosPendientes.map((h) => `
      <div class="tarjeta-aprobacion">
        <div class="fila-aprobacion">
          ${avatarHTML(h)}
          <div class="info-hijo">
            <strong>${h.nombre}</strong>
            <span>${h.aprobado ? 'Pide acceso desde su dispositivo' : `Quiere unirse como ${h.rol === 'padre' ? 'padre/madre' : 'hijo/a'}`}</span>
          </div>
        </div>
        <div class="acciones-tarea">
          <button class="btn btn-aprobar" type="button" data-accion="${h.aprobado ? 'dar-acceso' : 'aprobar-hijo'}" data-id="${h.id}">${h.aprobado ? 'Dar acceso' : 'Aprobar'}</button>
          <button class="btn btn-rechazar" type="button" data-accion="${h.aprobado ? 'denegar-acceso' : 'rechazar-hijo'}" data-id="${h.id}">Rechazar</button>
        </div>
      </div>`).join('');
  }

  // Tarjeta de una tarea individual, reutilizada tanto en "Tareas de la
  // familia" (padre) como en el modal de tareas pendientes de un hijo.
  // Si el hijo no tiene dispositivo propio, una tarea "pendiente" también
  // puede marcarse como hecha directamente por el padre: al no poder el
  // niño marcarla él mismo, ese único clic hace las dos cosas a la vez
  // (marcar + aprobar) y suma el saldo en el momento.
  function tarjetaTareaHTML(t, esSinDispositivo) {
    const info = ESTADO_LABEL[t.estado] || ESTADO_LABEL.pendiente;
    let acciones = '';
    if (t.estado === 'revision') {
      acciones = `<div class="acciones-tarea">
           <button class="btn btn-aprobar" type="button" data-accion="aprobar" data-id="${t.id}">Aprobar</button>
           <button class="btn btn-rechazar" type="button" data-accion="rechazar" data-id="${t.id}">Rechazar</button>
         </div>`;
    } else if (t.estado === 'pendiente' && esSinDispositivo) {
      acciones = `<div class="acciones-tarea">
           <button class="btn btn-aprobar" type="button" data-accion="marcar-hecha-padre" data-id="${t.id}">✔ Marcar como hecha</button>
         </div>`;
    }
    return `
      <div class="tarjeta-tarea" data-estancia="${t.estancia}">
        <span class="tarea-hijo">${t.miembroNombre || ''}</span>
        <div class="tarea-cabecera">
          <strong>${t.titulo}</strong>
          <span class="separador">|</span>
          ${renderizarFechaHora(t)}
          <span class="estado ${info.clase}">${info.texto}</span>
        </div>
        <div class="tarea-detalles">
          <span class="dato"><span class="figura cuadrado">■</span> ${escaparHTML(etiquetaEstancia(t.estancia))}</span>
          <span class="dato" data-saldo="dinero"><span class="figura circulo">●</span> ${textoDineroTarea(t)}</span>
          <span class="dato"><span class="figura triangulo">▲</span> +${t.puntos || 0} Pts</span>
        </div>
        ${acciones}
        <div class="gestion-tarea">
          <button class="btn-editar-tarea" type="button" data-editar="${t.id}">✏️ Editar</button>
          ${estaVencida(t) && !t.cerrada ? `
          <button class="btn-editar-tarea" type="button" data-decision="permitida" data-tarea="${t.id}">⏳ Dejar que la haga</button>
          <button class="btn-editar-tarea" type="button" data-decision="quitada" data-tarea="${t.id}">🚫 Quitársela</button>` : ''}
          <button class="btn-danger-texto" type="button" data-borrar="${t.id}">🗑️ Borrar</button>
        </div>
      </div>`;
  }

  function renderizarTareasPadre() {
    const contenedor = document.getElementById('lista-tareas-padre');
    if (!contenedor) return;
    const filtro = ESTADO.filtroTareasPadre;
    const hijoElegido = ESTADO.filtroHijoPadre || 'todos';
    // Solo tareas de hijos aprobados.
    const idsAprobados = new Set(ESTADO.hijosFamiliaCache.map((h) => h.id));
    const docs = ESTADO.tareasFamiliaCache
      .filter((t) => !t.cerrada && idsAprobados.has(t.miembroId))
      .filter((t) => filtro === 'todas' || t.estado === filtro)
      .filter((t) => hijoElegido === 'todos' || t.miembroId === hijoElegido);

    if (docs.length === 0) {
      contenedor.innerHTML = `<div class="estado-vacio"><span class="emoji-vacio">📋</span><p>${hijoElegido === 'todos' ? 'No hay tareas en esta categoría.' : 'Este hijo no tiene tareas en esta categoría.'}</p></div>`;
      return;
    }

    contenedor.innerHTML = docs.map((t) => {
      const esSinDispositivo = !!ESTADO.hijosFamiliaCache.find((h) => h.id === t.miembroId)?.sinDispositivo;
      return tarjetaTareaHTML(t, esSinDispositivo);
    }).join('');
  }

  // Todas las tareas pendientes (pendiente + en revisión) de un hijo
  // concreto, mostradas al hacer clic en su tarjeta desde "Tu familia".
  function renderizarTareasModalHijo(miembroId) {
    const contenedor = document.getElementById('lista-tareas-modal-hijo');
    if (!contenedor) return;
    const esSinDispositivo = !!ESTADO.hijosFamiliaCache.find((h) => h.id === miembroId)?.sinDispositivo;
    const docs = ESTADO.tareasFamiliaCache.filter((t) => t.miembroId === miembroId && !t.cerrada && t.estado !== 'rechazada');
    if (docs.length === 0) {
      contenedor.innerHTML = `<div class="estado-vacio"><span class="emoji-vacio">🎉</span><p>No tiene tareas pendientes.</p></div>`;
      return;
    }
    contenedor.innerHTML = docs.map((t) => tarjetaTareaHTML(t, esSinDispositivo)).join('');
  }

  // Dinero del hijo (en su cuenta y apartado en objetivos) dentro de su ficha.
  let objetivosFicha = null; // null mientras cargan
  let dejarDeEscucharFicha = null;

  function renderizarDineroModalHijo() {
    const caja = document.getElementById('resumen-dinero-hijo');
    const hijo = ESTADO.hijosFamiliaCache.find((h) => h.id === ESTADO.hijoModalTareasId);
    if (!caja || !hijo) return;
    if (document.body.dataset.gestion === 'puntos') { caja.innerHTML = ''; return; }
    const cuenta = Number(hijo.saldoDinero) || 0;
    const apartado = (objetivosFicha || []).reduce((suma, o) => suma + (Number(o.actual) || 0), 0);
    const cargando = objetivosFicha === null;
    const fila = (texto, valor) => `<div class="ficha-fila"><span>${texto}</span><strong>${valor}</strong></div>`;
    const objetivos = (objetivosFicha || []).map((o) => `
      <div class="ficha-objetivo">
        ${fila(escaparHTML(o.nombre || ''), `${formatearDinero(o.actual || 0)} de ${formatearDinero(o.total || 0)}`)}
        <progress value="${Number(o.actual) || 0}" max="${Number(o.total) || 1}"></progress>
      </div>`).join('');
    caja.innerHTML = `
      ${fila('En su cuenta', formatearDinero(cuenta))}
      ${fila('En objetivos', cargando ? '…' : formatearDinero(apartado))}
      ${fila('Total que tiene', cargando ? '…' : formatearDinero(cuenta + apartado))}
      <h3>Objetivos</h3>
      ${cargando ? '<p>Cargando…</p>' : objetivos || '<p>Todavía no tiene objetivos.</p>'}`;
  }

  function escucharObjetivosFicha(miembroId) {
    dejarDeEscucharFicha?.();
    objetivosFicha = null;
    renderizarDineroModalHijo();
    dejarDeEscucharFicha = refFamilia().collection('objetivos').where('miembroId', '==', miembroId)
      .onSnapshot((snap) => {
        objetivosFicha = snap.docs.map((d) => d.data());
        renderizarDineroModalHijo();
      }, (error) => {
        console.error(error);
        mostrarToast('No se pudieron cargar los objetivos', 'error');
      });
  }

  // Si el modal de tareas de un hijo está abierto, lo repinta con la
  // caché de tareas más reciente (por ejemplo, tras aprobar una desde
  // dentro del propio modal).
  function actualizarModalTareasHijoSiAbierto() {
    const modal = document.getElementById('modal-tareas-hijo');
    if (modal?.open && ESTADO.hijoModalTareasId) {
      renderizarTareasModalHijo(ESTADO.hijoModalTareasId);
      renderizarDineroModalHijo();
    }
  }

  // Filtro por hijo en "Tareas de la familia": un botón por hijo y "Todos".
  function renderizarFiltroHijos(hijosAprobados) {
    const caja = document.getElementById('filtro-hijos-padre');
    const lista = caja?.querySelector('.desplegable-lista');
    if (!caja || !lista) return;
    if (!hijosAprobados.some((h) => h.id === ESTADO.filtroHijoPadre) || hijosAprobados.length < 2) ESTADO.filtroHijoPadre = 'todos';
    caja.hidden = hijosAprobados.length < 2;
    ESTADO.opcionesFiltroHijos = [{ id: 'todos', nombre: 'Todos los hijos' }, ...hijosAprobados];
    const contenido = (h) => `${h.id === 'todos' ? '<span class="icono-todos" aria-hidden="true">👨‍👩‍👧</span>' : avatarHTML(h)}<span class="txt">${escaparHTML(h.nombre)}</span>`;
    lista.innerHTML = ESTADO.opcionesFiltroHijos.map((h) =>
      `<li role="presentation"><button type="button" role="option" class="op" data-hijo="${h.id}" aria-selected="${h.id === ESTADO.filtroHijoPadre}"><span class="op">${contenido(h)}</span>${h.id === ESTADO.filtroHijoPadre ? '<span class="check" aria-hidden="true">✓</span>' : ''}</button></li>`).join('');
    const actual = ESTADO.opcionesFiltroHijos.find((h) => h.id === ESTADO.filtroHijoPadre);
    caja.querySelector('.desplegable-valor').innerHTML = contenido(actual);
    renderizarTareasPadre();
  }

  // Fecha de hoy en hora local (toISOString da la de UTC y puede salir un día antes/después).
  function hoyLocal() {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  // Chip que arranca activo en transferencias/ajustes: en modo puntos, el de puntos.
  function indiceTipoInicial() {
    return document.body.dataset.gestion === 'puntos' ? 1 : 0;
  }

  let hijosParaTarea = [];
  // Casillas "También asignar a": todos los hijos menos el elegido arriba.
  function actualizarHijosExtra() {
    const campo = document.getElementById('campo-hijos-extra');
    const contenedor = document.getElementById('hijos-extra-nueva-tarea');
    const select = document.getElementById('hijo-nueva-tarea');
    if (!campo || !contenedor || !select) return;
    const editando = document.getElementById('modal-nueva-tarea')?.dataset.editando === '1';
    const marcados = new Set(Array.from(contenedor.querySelectorAll('input:checked')).map((i) => i.value));
    const primeraVez = !contenedor.querySelector('input');
    if (primeraVez && hijosParaTarea.length) marcados.add(hijosParaTarea[0].id);
    contenedor.innerHTML = hijosParaTarea.map((h) => `<label><input type="checkbox" value="${h.id}" data-nombre="${escaparHtmlAtributo(h.nombre)}"${marcados.has(h.id) ? ' checked' : ''}> ${escaparHtmlAtributo(h.nombre)}</label>`).join('');
    campo.hidden = editando;
    document.getElementById('campo-hijo-unico').hidden = !editando;
  }
  function escaparHtmlAtributo(t) {
    return String(t ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function poblarSelectHijos(hijosAprobados) {
    renderizarFiltroHijos(hijosAprobados);
    const select = document.getElementById('hijo-nueva-tarea');
    if (!select) return;
    const anterior = select.value;
    select.innerHTML = hijosAprobados.map((h) => `<option value="${h.id}" data-nombre="${escaparHtmlAtributo(h.nombre)}">${escaparHtmlAtributo(h.nombre)}</option>`).join('');
    if (anterior && hijosAprobados.some((h) => h.id === anterior)) select.value = anterior;
    hijosParaTarea = hijosAprobados;
    actualizarHijosExtra();
  }

  // Escucha en tiempo real el estado de aprobación de un miembro (hijo o
  // padre) mientras está en la pantalla de espera, y le mete dentro de la
  // app en cuanto alguien lo aprueba — sin que tenga que recargar nada.
  function escucharEstadoAprobacion(familiaId, miembroId) {
    const fRef = db.collection('familias').doc(familiaId);

    const cancelarListener = fRef.collection('miembros').doc(miembroId).onSnapshot(async (doc) => {
      if (!doc.exists) return;
      const datos = doc.data();

      if (datos.aprobado === true) {
        cancelarListener();
        ESTADO.listenersActivos = ESTADO.listenersActivos.filter((fn) => fn !== cancelarListener);

        const familiaDoc = await fRef.get();
        const familiaDatos = familiaDoc.data() || {};
        ESTADO.familiaActual = { id: familiaId, nombre: familiaDatos.nombre, codigo: familiaDatos.codigo, modoGestion: familiaDatos.modoGestion || 'ambos' };
        aplicarModoGestion(familiaDatos.modoGestion);
        ESTADO.miembroActual = { id: miembroId, nombre: datos.nombre, rol: datos.rol };
        mostrarToast(`¡Cuenta aprobada! Bienvenido/a, ${datos.nombre}`, 'exito');

        if (datos.rol === 'padre') {
          iniciarSesionPadre();
          irAPantalla('pantalla-padre-inicio');
          tutorialAutomatico('padre', 'unido');
        } else {
          iniciarSesionHijo();
          irAPantalla('pantalla-tareas-hijo');
          tutorialAutomatico('hijo', 'unido');
        }
      }
    });

    ESTADO.listenersActivos.push(cancelarListener);
  }

  /* ---- Hijo que estrena dispositivo: solicita acceso y crea su PIN ---- */
  const CLAVE_ACCESO = 'familyneat_solicitud_acceso';
  let accesoPendiente = null; // { familiaId, miembroId, token }
  let cancelarEscuchaAcceso = null;

  const refAcceso = (s) => db.collection('familias').doc(s.familiaId).collection('miembros').doc(s.miembroId);

  function terminarSolicitudAcceso() {
    cancelarEscuchaAcceso?.();
    cancelarEscuchaAcceso = null;
    accesoPendiente = null;
    localStorage.removeItem(CLAVE_ACCESO);
    const modal = document.getElementById('modal-crear-pin');
    if (modal.open) modal.close();
  }

  async function solicitarAcceso(familiaId, miembro) {
    // El código identifica a este dispositivo: el acceso concedido solo vale aquí.
    const solicitud = { familiaId, miembroId: miembro.id, token: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
    await refAcceso(solicitud).update({ acceso: { estado: 'solicitado', token: solicitud.token } });
    localStorage.setItem(CLAVE_ACCESO, JSON.stringify(solicitud));
    esperarAcceso(solicitud);
    db.collection('familias').doc(familiaId).collection('notificaciones').add({
      texto: `${miembro.nombre} solicita acceso. Revísalo en Gestión de la familia.`,
      leida: false,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    }).then(avisarServidor).catch((e) => console.warn(e));
  }

  function esperarAcceso(solicitud) {
    cancelarEscuchaAcceso?.();
    accesoPendiente = solicitud;
    document.getElementById('espera-titulo').textContent = '¡Solicitud enviada! 👋';
    document.getElementById('espera-texto').textContent = 'Cuando te den acceso, podrás crear tu PIN y entrar.';
    document.getElementById('espera-pasos').innerHTML = [
      'Pide a tu padre o madre que abra Ajustes → Gestión de la familia.',
      'Que pulse «Dar acceso» junto a tu nombre.',
      'Crea tu PIN de 4 números en este dispositivo.',
    ].map((p) => `<li>${p}</li>`).join('');
    irAPantalla('pantalla-espera-aprobacion');

    cancelarEscuchaAcceso = refAcceso(solicitud).onSnapshot((doc) => {
      const datos = doc.exists ? doc.data() : null;
      if (!datos || datos.acceso?.token !== solicitud.token) {
        terminarSolicitudAcceso();
        mostrarToast('No se ha concedido el acceso. Puedes volver a solicitarlo.', 'info');
        irAPantalla('pantalla-inicio');
        return;
      }
      const modal = document.getElementById('modal-crear-pin');
      if (datos.acceso.estado === 'concedido' && !modal.open) {
        document.getElementById('form-crear-pin').reset();
        document.getElementById('error-crear-pin').textContent = '';
        modal.showModal();
      }
    });
    ESTADO.listenersActivos.push(cancelarEscuchaAcceso);
  }

  async function guardarPinNuevo(pin) {
    const solicitud = accesoPendiente;
    const ref = refAcceso(solicitud);
    const [miembroDoc, familiaDoc] = await Promise.all([ref.get(), db.collection('familias').doc(solicitud.familiaId).get()]);
    const datos = miembroDoc.data();
    if (datos?.acceso?.token !== solicitud.token || datos.acceso.estado !== 'concedido') throw new Error('Acceso no vigente');
    const secretoHash = await hashTexto(pin);
    // Se deja de escuchar antes de escribir, porque al guardar se borra la solicitud.
    cancelarEscuchaAcceso?.();
    try {
      await ref.update({ secretoHash, sinDispositivo: false, acceso: firebase.firestore.FieldValue.delete() });
    } catch (error) {
      esperarAcceso(solicitud);
      throw error;
    }
    terminarSolicitudAcceso();
    const familia = familiaDoc.data() || {};
    ESTADO.familiaActual = { id: solicitud.familiaId, nombre: familia.nombre, codigo: familia.codigo, modoGestion: familia.modoGestion || 'ambos' };
    aplicarModoGestion(familia.modoGestion);
    ESTADO.miembroActual = { id: solicitud.miembroId, nombre: datos.nombre, rol: 'hijo' };
    iniciarSesionHijo();
    irAPantalla('pantalla-tareas-hijo');
    tutorialAutomatico('hijo', 'unido');
  }

  function inicializarAccesoHijo() {
    const boton = document.getElementById('btn-solicitar-acceso');
    boton.addEventListener('click', async () => {
      const miembro = ESTADO.perfilSeleccionado;
      if (!miembro || !ESTADO.familiaActual) return;
      boton.disabled = true;
      try {
        await solicitarAcceso(ESTADO.familiaActual.id, miembro);
        document.getElementById('modal-login').close();
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo enviar la solicitud. Inténtalo de nuevo.', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    const modal = document.getElementById('modal-crear-pin');
    modal.addEventListener('cancel', (e) => e.preventDefault());
    // Algunos navegadores cierran el diálogo al insistir con Escape o "atrás".
    modal.addEventListener('close', () => { if (accesoPendiente && !modal.open) modal.showModal(); });

    const form = document.getElementById('form-crear-pin');
    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const pin = document.getElementById('crear-pin').value;
      const error = document.getElementById('error-crear-pin');
      if (!/^\d{4}$/.test(pin)) { error.textContent = 'El PIN debe tener 4 números.'; return; }
      if (pin !== document.getElementById('crear-pin-repetir').value) { error.textContent = 'Los dos PIN no coinciden.'; return; }
      error.textContent = '';
      const enviar = form.querySelector('button[type="submit"]');
      enviar.disabled = true;
      try {
        await guardarPinNuevo(pin);
      } catch (e) {
        console.error(e);
        error.textContent = 'No se pudo guardar el PIN. Inténtalo de nuevo.';
      } finally {
        enviar.disabled = false;
      }
    });
  }

  function iniciarSesionHijo() {
    guardarSesion();
    limpiarListeners();
    ESTADO.listenersActivos.push(escucharAutomatizaciones());
    vigilarEliminacion();
    const { id: familiaId } = ESTADO.familiaActual;
    const { id: miembroId, nombre } = ESTADO.miembroActual;
    ponerNombreEnCabeceras(PANTALLAS_DASHBOARD_HIJO, nombre);
    actualizarNombreFamiliaUI();

    const fRef = db.collection('familias').doc(familiaId);

    ESTADO.listenersActivos.push(
      fRef.collection('miembros').doc(miembroId).onSnapshot((doc) => {
        if (doc.exists) {
          // Si ha iniciado sesión, ya tiene dispositivo: pasa a ser un hijo normal.
          if (doc.data().sinDispositivo) {
            doc.ref.update({ sinDispositivo: false }).catch((e) => console.warn(e));
          }
          renderizarSaldos(doc.data());
          renderizarPagaRetenida(doc.data());
          actualizarAvatarCabeceras(doc.data());
        }
      }),
      // Más nueva arriba, más vieja abajo: orden por fecha de creación descendente.
      fRef.collection('tareas').where('miembroId', '==', miembroId)
        .orderBy('creadoEn', 'desc').onSnapshot((snap) => {
          const tareasHijo = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          ultimasTareasHijo = tareasHijo;
          renderizarTareasHijo(tareasHijo);
          revisarTareasVencidas(tareasHijo);
        }),
      fRef.collection('movimientos').where('miembroId', '==', miembroId)
        .orderBy('creadoEn', 'desc').limit(10).onSnapshot((snap) => {
          renderizarMovimientos(snap.docs.map((d) => d.data()));
        }),
      fRef.collection('miembros').where('rol', '==', 'hijo').where('aprobado', '==', true)
  .onSnapshot((snap) => {
    const hijos = snap.docs.map((d) => d.data());
    hijos.sort((a, b) => (b.puntosSemana || 0) - (a.puntosSemana || 0));
    renderizarRanking(hijos);
  }, (error) => {
    console.error('No se pudo cargar el ranking:', error);
  }),
      fRef.collection('objetivos').where('miembroId', '==', miembroId).onSnapshot((snap) => {
        renderizarObjetivos(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      // Recompensa semanal configurada por los padres en Ajustes.
      fRef.onSnapshot((doc) => {
        if (!doc.exists) return;
        aplicarModoGestion(doc.data().modoGestion);
        if (doc.data().nombre) { ESTADO.familiaActual.nombre = doc.data().nombre; actualizarNombreFamiliaUI(); }
        renderizarRecompensaSemanal(doc.data());
        aplicarEstancias(doc.data().estancias, doc.data().estanciasOcultas);
        ESTADO.familiaActual.foto = doc.data().foto || '';
        pintarFotoFamilia();
      })
    );

    comprobarYReiniciarRankingSemanal(familiaId);
    revisarPagas();
  }

  let notificacionesYaCargadas = false;
  let notificacionesActuales = [];

  function renderizarNotificaciones(lista) {
    notificacionesActuales = lista;
    const sinLeer = lista.filter((n) => !n.leida).length;
    document.querySelectorAll('.contador-campana').forEach((c) => { c.hidden = sinLeer === 0; c.textContent = sinLeer > 9 ? '9+' : sinLeer; });
    const ul = document.getElementById('lista-notificaciones');
    if (!ul) return;
    const borrar = document.getElementById('btn-limpiar-notificaciones');
    if (borrar) borrar.hidden = lista.length === 0;
    if (!lista.length) {
      ul.innerHTML = '<li class="vacio">No tienes notificaciones</li>';
      return;
    }
    ul.innerHTML = lista.map((n) => {
      const fecha = n.creadoEn?.toDate?.();
      const cuando = fecha ? fecha.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      return `<li class="${n.leida ? '' : 'nueva'}"><span aria-hidden="true">${n.tipo === 'tarea-revision' ? '✅' : n.tipo === 'paga-retenida' ? '💰' : n.tipo === 'hijo-nuevo' ? '👋' : n.tipo === 'ranking' ? '🏆' : '⏰'}</span><div>${escaparHTML(n.texto || '')}<small>${cuando}</small></div></li>`;
    }).join('');
  }

  // El padre decide qué pasa con una tarea vencida. Quitarla no borra el
  // documento: queda guardado, pero deja de verse.
  async function decidirTareaVencida(tareaId, decision) {
    const tareaRef = refFamilia().collection('tareas').doc(tareaId);
    return db.runTransaction(async (tx) => {
      const doc = await tx.get(tareaRef);
      const estado = doc.exists ? doc.data().estado : null;
      const abierta = estado === 'pendiente' || estado === 'rechazada';
      const resuelta = abierta ? decision : 'cerrada';
      if (abierta) {
        const quitar = decision === 'quitada';
        tx.update(tareaRef, { fueraDePlazo: !quitar, cerrada: quitar, ocultaHijo: quitar });
      }
            return resuelta;
    });
  }

  function inicializarNotificaciones() {
    const modal = document.getElementById('modal-notificaciones');
    document.body.addEventListener('click', (e) => {
      if (e.target.closest('[data-accion="abrir-notificaciones"]')) modal?.showModal();
    });
    modal?.addEventListener('click', (e) => {
      if (e.target !== modal) return;
      const r = modal.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close();
    });
    // Al cerrar el menú, todo lo que había se da por leído.
    modal?.addEventListener('close', async () => {
      const sinLeer = notificacionesActuales.filter((n) => !n.leida);
      if (!sinLeer.length || !ESTADO.familiaActual) return;
      const lote = db.batch();
      sinLeer.forEach((n) => lote.update(refFamilia().collection('notificaciones').doc(n.id), { leida: true }));
      await lote.commit().catch(console.error);
    });
    document.getElementById('btn-limpiar-notificaciones')?.addEventListener('click', async () => {
      if (!await confirmarEnApp('Se borrarán todas tus notificaciones.', { titulo: '¿Borrar notificaciones?', aceptar: 'Borrar' })) return;
      const lote = db.batch();
      notificacionesActuales.forEach((n) => lote.delete(refFamilia().collection('notificaciones').doc(n.id)));
      await lote.commit().catch((e) => { console.error(e); mostrarToast('No se pudieron borrar', 'error'); });
    });
  }

  function iniciarSesionPadre() {
    notificacionesYaCargadas = false;
    automatizaciones = [];
    guardarSesion();
    limpiarListeners();
    ESTADO.listenersActivos.push(escucharAutomatizaciones());
    vigilarEliminacion();
    const { id: familiaId, codigo } = ESTADO.familiaActual;
    const { id: miembroId, nombre } = ESTADO.miembroActual;
    ponerNombreEnCabeceras(PANTALLAS_DASHBOARD_PADRE, nombre);

    const textoCodigo = document.getElementById('texto-codigo-familia');
    if (textoCodigo) textoCodigo.textContent = codigo ? `NEAT-${codigo}` : '—';
    const textoCodigoAjustes = document.getElementById('texto-codigo-familia-ajustes');
    if (textoCodigoAjustes) textoCodigoAjustes.textContent = codigo ? `NEAT-${codigo}` : '—';
    const inputNombreFamilia = document.getElementById('ajustes-nombre-familia');
    if (inputNombreFamilia) inputNombreFamilia.value = ESTADO.familiaActual.nombre || '';
    actualizarResumenAjustes();
    cargarEmailCuenta();

    const fRef = db.collection('familias').doc(familiaId);

    comprobarYReiniciarRankingSemanal(familiaId);
    revisarPagas();

    ESTADO.listenersActivos.push(
      fRef.collection('miembros').doc(miembroId).onSnapshot((doc) => {
        if (doc.exists) {
          actualizarAvatarCabeceras(doc.data());
          ESTADO.miembroActual.creadoEn = doc.data().creadoEn;
          actualizarResumenAjustes();
        }
      }),
      fRef.collection('notificaciones').orderBy('creadoEn', 'desc').limit(30).onSnapshot((snap) => {
        if (notificacionesYaCargadas) {
          const nuevas = snap.docChanges().filter((c) => c.type === 'added' && !c.doc.metadata.hasPendingWrites);
          // Si llegan varias a la vez, un solo mensaje en lugar de uno por cada una.
          if (nuevas.length === 1) mostrarToast(`🔔 ${nuevas[0].doc.data().texto}`, 'info');
          else if (nuevas.length > 1) mostrarToast(`🔔 Tienes ${nuevas.length} notificaciones nuevas`, 'info');
        }
        notificacionesYaCargadas = true;
        renderizarNotificaciones(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }, (error) => console.error('No se pudieron cargar las notificaciones:', error)),
      fRef.collection('miembros').onSnapshot((snap) => {
        const miembros = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

        const hijosAprobados = miembros.filter((m) => m.rol === 'hijo' && m.aprobado);
        ESTADO.hijosFamiliaCache = hijosAprobados;
        renderizarHijosInicio(hijosAprobados);
        renderizarTareasPadre();
        actualizarModalTareasHijoSiAbierto();
        renderizarRankingPadreInicio(hijosAprobados);
        poblarSelectHijos(hijosAprobados);

        const pendientes = miembros.filter((m) => !m.aprobado || m.acceso?.estado === 'solicitado');
        renderizarAprobaciones(pendientes);

        const todosAprobados = miembros.filter((m) => m.aprobado);
        renderizarFamiliaCompleta(todosAprobados);
        ESTADO.numMiembros = todosAprobados.length;
        actualizarResumenAjustes();

        // Los nombres/lista de hijos pueden haber llegado o cambiado ahora,
        // así que volvemos a pintar los movimientos con la info actualizada.
        renderizarMovimientosPadre();
      }),
      // Más nueva arriba, más vieja abajo. Las aprobadas se archivan y
      // desaparecen de aquí automáticamente (ver resolverTarea).
      fRef.collection('tareas').orderBy('creadoEn', 'desc').onSnapshot((snap) => {
        ESTADO.tareasFamiliaCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        revisarTareasVencidas(ESTADO.tareasFamiliaCache);
        renderizarTareasPadre();
        // El contador de pendientes en cada tarjeta de "Tu familia" depende
        // de esta misma caché, así que se repinta también aquí.
        renderizarHijosInicio(ESTADO.hijosFamiliaCache);
        actualizarModalTareasHijoSiAbierto();
      }),
      // Se traen todos los movimientos de la familia, aunque en el inicio
      // del padre solo se acaban mostrando los pagos hijo→padre (el resto
      // se descarta al renderizar, ver renderizarMovimientosPadre).
      fRef.collection('movimientos').orderBy('creadoEn', 'desc').limit(30).onSnapshot((snap) => {
        ESTADO.movimientosFamiliaCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderizarMovimientosPadre();
      }),
      // Nombre de familia y modo de pago, para tenerlos al día en Ajustes.
      fRef.onSnapshot((doc) => {
        if (!doc.exists) return;
        const datos = doc.data();
        ESTADO.familiaActual.nombre = datos.nombre || ESTADO.familiaActual.nombre;
        ESTADO.familiaActual.modoPago = datos.modoPago || 'tarea';
        ESTADO.familiaActual.modoGestion = datos.modoGestion || 'ambos';
        aplicarModoGestion(ESTADO.familiaActual.modoGestion);
        const inputNombreFamilia = document.getElementById('ajustes-nombre-familia');
        if (inputNombreFamilia && document.activeElement !== inputNombreFamilia) {
          inputNombreFamilia.value = ESTADO.familiaActual.nombre || '';
        }
        ESTADO.familiaActual.pagaImporte = datos.pagaImporte;
        ESTADO.familiaActual.pagaFrecuencia = datos.pagaFrecuencia;
        aplicarModoPagoUI(ESTADO.familiaActual.modoPago);
        renderizarHijosInicio(ESTADO.hijosFamiliaCache);
        actualizarCampoDineroNuevaTarea();
        ESTADO.familiaActual.foto = datos.foto || '';
        pintarFotoFamilia();
        aplicarEstancias(datos.estancias, datos.estanciasOcultas);
        actualizarResumenAjustes(datos);

        const avisoRecompensa = document.querySelector('#texto-recompensa-padre strong');
        if (avisoRecompensa) avisoRecompensa.textContent = (datos.recompensaSemanal || '').trim() || 'sin definir (ponla en Ajustes)';

        Object.assign(ESTADO.familiaActual, { rankingDia: datos.rankingDia ?? 1, rankingHora: datos.rankingHora || '00:00' });
        if (!document.getElementById('modal-ajustes-recompensa')?.open) {
          document.getElementById('ajustes-ranking-dia').value = String(datos.rankingDia ?? 1);
          document.getElementById('ajustes-ranking-hora').value = datos.rankingHora || '00:00';
          document.getElementById('ajustes-ranking-avisar').checked = datos.rankingAvisar !== false;
        }
        const inputRecompensa = document.getElementById('ajustes-recompensa-texto');
        if (inputRecompensa && document.activeElement !== inputRecompensa) {
          inputRecompensa.value = datos.recompensaSemanal || '';
        }
      })
    );
  }

    // Al arrancar, si hay una sesión guardada, comprueba que el miembro
  // sigue existiendo y aprobado, y entra directamente a su dashboard
  // sin pasar por la pantalla de inicio.
  async function intentarRestaurarSesion() {
    const sesion = cargarSesionGuardada();
    if (!sesion) return false;

    try {
      const refFam = db.collection('familias').doc(sesion.familiaId);
      const [familiaDoc, miembroDoc] = await Promise.all([
        refFam.get(),
        refFam.collection('miembros').doc(sesion.miembroId).get(),
      ]);
      if (!familiaDoc.exists || !miembroDoc.exists || !miembroDoc.data().aprobado) { borrarSesionGuardada(); return false; }

      const familiaDatos = familiaDoc.data();
      const miembroDatos = miembroDoc.data();
      ESTADO.familiaActual = { id: sesion.familiaId, nombre: familiaDatos.nombre, codigo: familiaDatos.codigo, modoGestion: familiaDatos.modoGestion || 'ambos' };
        aplicarModoGestion(familiaDatos.modoGestion);
      ESTADO.miembroActual = { id: sesion.miembroId, nombre: miembroDatos.nombre, rol: miembroDatos.rol };

      if (miembroDatos.rol === 'padre') {
        iniciarSesionPadre();
        irAPantalla('pantalla-padre-inicio');
      } else {
        iniciarSesionHijo();
        irAPantalla('pantalla-tareas-hijo');
      }
      return true;
    } catch (error) {
      console.error('No se pudo restaurar la sesión:', error);
      return false;
    }
  }

  /* ================================================================
     10. SELECTOR DE AVATAR ANIMAL (registro de hijos)
     ================================================================ */
  // Engancha el mismo comportamiento de selección a cualquier selector de
  // avatar-animal que exista en la página (registro de hijo desde el propio
  // dispositivo, y el formulario de "Añadir hijo sin dispositivo" del padre).
  function inicializarSelectorAvatarAnimal() {
    ['selector-avatar-hijo', 'selector-avatar-hijo-manual'].forEach((idContenedor) => {
      const contenedor = document.getElementById(idContenedor);
      if (!contenedor) return;
      contenedor.addEventListener('click', (evento) => {
        const boton = evento.target.closest('.opcion-avatar-animal');
        if (!boton) return;
        contenedor.querySelectorAll('.opcion-avatar-animal').forEach((b) => b.classList.remove('seleccionado'));
        boton.classList.add('seleccionado');
      });
    });
  }

  function obtenerEmojiSeleccionado(idContenedor = 'selector-avatar-hijo') {
    return document.querySelector(`#${idContenedor} .opcion-avatar-animal.seleccionado`)?.dataset.emoji || '🐶';
  }

  /* ================================================================
     10.1 FOTO DE PERFIL REAL (cualquier miembro, desde el menú de perfil)
     ================================================================ */
  // Redimensiona/recorta la imagen a un cuadrado pequeño en el propio
  // navegador (sin subirla a ningún sitio) y la devuelve como base64,
  // lista para guardar directamente dentro del documento de Firestore.
  function comprimirImagen(archivo) {
    return new Promise((resolve, reject) => {
      const lector = new FileReader();
      lector.onload = (eventoLectura) => {
        const img = new Image();
        img.onload = () => {
          const TAMANIO = 200;
          const lado = Math.min(img.width, img.height);
          const sx = (img.width - lado) / 2;
          const sy = (img.height - lado) / 2;
          const canvas = document.createElement('canvas');
          canvas.width = TAMANIO;
          canvas.height = TAMANIO;
          canvas.getContext('2d').drawImage(img, sx, sy, lado, lado, 0, 0, TAMANIO, TAMANIO);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        };
        img.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        img.src = eventoLectura.target.result;
      };
      lector.onerror = () => reject(new Error('No se pudo leer el archivo.'));
      lector.readAsDataURL(archivo);
    });
  }

  /* ================================================================
     10.1A RECORTAR FOTO (recuadro con esquinas arrastrables)
     ================================================================ */
  const TAMANIO_CONTENEDOR_RECORTE = 300; // debe coincidir con el CSS de .lienzo-recortar-foto
  const TAMANIO_MINIMO_CAJA_RECORTE = 60;

  // Estado del recortador: dimensiones reales de la imagen, su rectángulo
  // renderizado dentro del contenedor (con "contain", centrada), la caja
  // de recorte actual (siempre cuadrada) y qué se está arrastrando ahora
  // mismo (mover la caja entera, o una de sus 4 esquinas).
  const recorteFoto = {
    natW: 0, natH: 0,
    imgLeft: 0, imgTop: 0, imgW: 0, imgH: 0,
    caja: { x: 0, y: 0, size: 0 },
    modo: null, // null | 'mover' | 'tl' | 'tr' | 'bl' | 'br'
    inicioPX: 0, inicioPY: 0,
    cajaInicio: { x: 0, y: 0, size: 0 },
    callbackConfirmar: null,
  };

  function actualizarCajaRecorteDOM() {
    const caja = document.getElementById('caja-recorte');
    if (!caja) return;
    caja.style.left = `${recorteFoto.caja.x}px`;
    caja.style.top = `${recorteFoto.caja.y}px`;
    caja.style.width = `${recorteFoto.caja.size}px`;
    caja.style.height = `${recorteFoto.caja.size}px`;
  }

  // Asegura que la caja de recorte nunca se salga de la imagen y respeta
  // el tamaño mínimo. Se usa tras mover la caja (el tamaño no cambia).
  function clampCajaRecorte() {
    const { imgLeft, imgTop, imgW, imgH } = recorteFoto;
    const caja = recorteFoto.caja;
    caja.size = Math.min(Math.max(caja.size, TAMANIO_MINIMO_CAJA_RECORTE), Math.min(imgW, imgH));
    caja.x = Math.min(Math.max(caja.x, imgLeft), imgLeft + imgW - caja.size);
    caja.y = Math.min(Math.max(caja.y, imgTop), imgTop + imgH - caja.size);
  }

  // Calcula la nueva caja al arrastrar una esquina: la esquina OPUESTA a
  // la que se arrastra se queda fija (como en cualquier recortador de
  // fotos normal), y el tamaño crece/decrece hacia el puntero sin salirse
  // nunca de los límites de la imagen.
  function calcularCajaAlRedimensionar(modo, anchor, p, imgRect) {
    const direccion = {
      br: { dx: 1, dy: 1 },
      tl: { dx: -1, dy: -1 },
      tr: { dx: 1, dy: -1 },
      bl: { dx: -1, dy: 1 },
    }[modo];

    const tamanioBruto = Math.max(
      direccion.dx > 0 ? (p.x - anchor.x) : (anchor.x - p.x),
      direccion.dy > 0 ? (p.y - anchor.y) : (anchor.y - p.y)
    );

    const maxX = direccion.dx > 0 ? (imgRect.imgLeft + imgRect.imgW - anchor.x) : (anchor.x - imgRect.imgLeft);
    const maxY = direccion.dy > 0 ? (imgRect.imgTop + imgRect.imgH - anchor.y) : (anchor.y - imgRect.imgTop);
    const tamanioMaximo = Math.min(maxX, maxY);

    const size = Math.min(Math.max(tamanioBruto, TAMANIO_MINIMO_CAJA_RECORTE), tamanioMaximo);
    const x = direccion.dx > 0 ? anchor.x : anchor.x - size;
    const y = direccion.dy > 0 ? anchor.y : anchor.y - size;

    return { x, y, size };
  }

  // Abre el recortador para "archivo" (venga de la cámara o de la galería).
  // Muestra la imagen COMPLETA (sin recortar ni hacer zoom automático) y
  // deja que el usuario elija el encuadre moviendo/redimensionando la caja.
  // Cuando confirma, se le pasa a onConfirmar el dataURL ya recortado a un
  // cuadrado de 200x200, listo para guardar.
  function abrirRecortadorFoto(archivo, onConfirmar) {
    // Acepta un archivo o una foto ya guardada (data URL), para volver a ajustarla.
    const guardada = typeof archivo === 'string';
    if (!guardada && !archivo?.type.startsWith('image/')) {
      mostrarToast('Elige un archivo de imagen', 'error');
      return;
    }
    const modal = document.getElementById('modal-recortar-foto');
    const img = document.getElementById('img-recortar-foto');
    const lector = new FileReader();
    lector.onload = (eventoLectura) => { img.src = eventoLectura.target.result; };
      img.onload = () => {
        recorteFoto.natW = img.naturalWidth;
        recorteFoto.natH = img.naturalHeight;

        // Se abre antes de medir: en móviles estrechos el lienzo mide menos de 300px.
        if (!modal.open) modal.showModal();
        const lado = document.getElementById('lienzo-recortar-foto').clientWidth || TAMANIO_CONTENEDOR_RECORTE;

        // "contain": la imagen entera cabe dentro del contenedor, centrada.
        const escala = Math.min(
          lado / recorteFoto.natW,
          lado / recorteFoto.natH
        );
        recorteFoto.imgW = recorteFoto.natW * escala;
        recorteFoto.imgH = recorteFoto.natH * escala;
        recorteFoto.imgLeft = (lado - recorteFoto.imgW) / 2;
        recorteFoto.imgTop = (lado - recorteFoto.imgH) / 2;

        img.style.width = `${recorteFoto.imgW}px`;
        img.style.height = `${recorteFoto.imgH}px`;
        img.style.left = `${recorteFoto.imgLeft}px`;
        img.style.top = `${recorteFoto.imgTop}px`;

        // Caja inicial: el cuadrado más grande posible, centrado sobre la imagen.
        const ladoInicial = Math.min(recorteFoto.imgW, recorteFoto.imgH);
        recorteFoto.caja = {
          size: ladoInicial,
          x: recorteFoto.imgLeft + (recorteFoto.imgW - ladoInicial) / 2,
          y: recorteFoto.imgTop + (recorteFoto.imgH - ladoInicial) / 2,
        };
        actualizarCajaRecorteDOM();

        recorteFoto.callbackConfirmar = onConfirmar;
      };
      img.onerror = () => mostrarToast('No se pudo leer la imagen.', 'error');
    lector.onerror = () => mostrarToast('No se pudo leer el archivo.', 'error');
    if (guardada) img.src = archivo;
    else lector.readAsDataURL(archivo);
  }

  function inicializarRecortadorFoto() {
    const modal = document.getElementById('modal-recortar-foto');
    const contenedor = document.getElementById('lienzo-recortar-foto');
    const caja = document.getElementById('caja-recorte');
    if (!modal || !contenedor || !caja) return;

    function posicionRelativa(evento) {
      const rect = contenedor.getBoundingClientRect();
      return { x: evento.clientX - rect.left, y: evento.clientY - rect.top };
    }

    function empezarArrastre(evento, modo) {
      evento.stopPropagation();
      recorteFoto.modo = modo;
      const p = posicionRelativa(evento);
      recorteFoto.inicioPX = p.x;
      recorteFoto.inicioPY = p.y;
      recorteFoto.cajaInicio = { ...recorteFoto.caja };
      contenedor.setPointerCapture?.(evento.pointerId);
    }

    // Arrastrar dentro de la caja (pero no sobre una esquina) = mover.
    caja.addEventListener('pointerdown', (evento) => {
      if (evento.target.classList.contains('asa-recorte')) return;
      empezarArrastre(evento, 'mover');
    });

    // Arrastrar una esquina = redimensionar desde esa esquina.
    caja.querySelectorAll('.asa-recorte').forEach((asa) => {
      asa.addEventListener('pointerdown', (evento) => {
        empezarArrastre(evento, asa.dataset.esquina);
      });
    });

    contenedor.addEventListener('pointermove', (evento) => {
      if (!recorteFoto.modo) return;
      const p = posicionRelativa(evento);
      const inicio = recorteFoto.cajaInicio;

      if (recorteFoto.modo === 'mover') {
        recorteFoto.caja.x = inicio.x + (p.x - recorteFoto.inicioPX);
        recorteFoto.caja.y = inicio.y + (p.y - recorteFoto.inicioPY);
      } else {
        // La esquina opuesta a la que se arrastra actúa como punto fijo.
        const anclas = {
          br: { x: inicio.x, y: inicio.y },
          tl: { x: inicio.x + inicio.size, y: inicio.y + inicio.size },
          tr: { x: inicio.x, y: inicio.y + inicio.size },
          bl: { x: inicio.x + inicio.size, y: inicio.y },
        };
        recorteFoto.caja = calcularCajaAlRedimensionar(recorteFoto.modo, anclas[recorteFoto.modo], p, recorteFoto);
      }

      clampCajaRecorte();
      actualizarCajaRecorteDOM();
    });

    function terminarArrastre() { recorteFoto.modo = null; }
    contenedor.addEventListener('pointerup', terminarArrastre);
    contenedor.addEventListener('pointercancel', terminarArrastre);

    document.getElementById('btn-cancelar-recorte-foto')?.addEventListener('click', () => modal.close());
    modal.addEventListener('close', () => { recorteFoto.callbackConfirmar = null; });

    document.getElementById('btn-confirmar-recorte-foto')?.addEventListener('click', async () => {
      const img = document.getElementById('img-recortar-foto');
      // Factor para pasar de coordenadas "en pantalla" a píxeles reales de la imagen original.
      const escalaInversa = recorteFoto.natW / recorteFoto.imgW;

      const origenX = (recorteFoto.caja.x - recorteFoto.imgLeft) * escalaInversa;
      const origenY = (recorteFoto.caja.y - recorteFoto.imgTop) * escalaInversa;
      const ladoOrigen = recorteFoto.caja.size * escalaInversa;

      const TAMANIO_SALIDA = 320;
      const canvas = document.createElement('canvas');
      canvas.width = TAMANIO_SALIDA;
      canvas.height = TAMANIO_SALIDA;
      canvas.getContext('2d').drawImage(img, origenX, origenY, ladoOrigen, ladoOrigen, 0, 0, TAMANIO_SALIDA, TAMANIO_SALIDA);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);

      const callback = recorteFoto.callbackConfirmar;
      modal.close();
      if (callback) {
        try {
          await callback(dataUrl);
        } catch (error) {
          console.error(error);
          mostrarToast('No se pudo guardar la foto', 'error');
        }
      }
    });
  }

  /* ================================================================
     10.1B FOTO/LOGO DEL ADULTO (pantalla previa a crear/unirse familia)
     ================================================================ */
  // Foto hecha con la cámara: se recorta automáticamente al centro y se
  // guarda ya (comprimirImagen). Foto elegida de la galería: se abre el
  // recortador para que el adulto elija qué parte usar. En ambos casos el
  // resultado se guarda temporalmente en memoria (avatarImagenAdultoTemp),
  // a la espera de que el adulto pulse "Continuar" (o "Omitir por ahora").
  function inicializarLogoAdulto() {
    const inputCamara = document.getElementById('input-logo-adulto-camara');
    const inputGaleria = document.getElementById('input-logo-adulto');
    const preview = document.getElementById('avatar-preview-adulto');
    const btnContinuar = document.getElementById('btn-continuar-logo-adulto');
    const btnOmitir = document.getElementById('btn-omitir-logo-adulto');

    // Los botones "Hacer foto"/"Subir foto" son <label for="...">, así que
    // el propio navegador abre la cámara o el selector de archivos de
    // forma nativa al tocarlos — no hace falta (ni conviene) disparar
    // click() por JS.

    const aplicarVistaPrevia = (dataUrl) => {
      avatarImagenAdultoTemp = dataUrl;
      if (preview) {
        preview.style.backgroundImage = `url(${dataUrl})`;
        preview.style.backgroundSize = 'cover';
        preview.style.backgroundPosition = 'center';
        preview.textContent = '';
      }
    };

        inputCamara?.addEventListener('change', (evento) => {
      const archivo = evento.target.files[0];
      evento.target.value = '';
      if (!archivo) return;
      abrirRecortadorFoto(archivo, (dataUrl) => aplicarVistaPrevia(dataUrl));
    });

    inputGaleria?.addEventListener('change', (evento) => {
      const archivo = evento.target.files[0];
      evento.target.value = '';
      if (!archivo) return;
      abrirRecortadorFoto(archivo, (dataUrl) => aplicarVistaPrevia(dataUrl));
    });

    const continuarConLogo = () => {
      if (ESTADO.registroTemporalAdulto) {
        ESTADO.registroTemporalAdulto.avatarImagen = avatarImagenAdultoTemp || ESTADO.registroTemporalAdulto.avatarImagen || null;
      }
      avatarImagenAdultoTemp = null;
      if (preview) {
        preview.style.backgroundImage = 'none';
        preview.style.background = '#00C9A7';
        preview.textContent = '?';
      }
      irAPantalla('pantalla-opcion-familia');
    };

    btnContinuar?.addEventListener('click', continuarConLogo);
    btnOmitir?.addEventListener('click', continuarConLogo);
  }

    /* ================================================================
     10.1C FOTO DE PERFIL (miembro ya logueado, desde el menú de perfil)
     ================================================================ */
  function inicializarFotoPerfil() {
    const inputCamara = document.getElementById('input-foto-perfil-camara');
    const inputGaleria = document.getElementById('input-foto-perfil');
    const modalMenu = document.getElementById('modal-menu-perfil');

    async function guardarNuevaFoto(dataUrl) {
      if (!ESTADO.miembroActual || !ESTADO.familiaActual) return;
      try {
        await refFamilia().collection('miembros').doc(ESTADO.miembroActual.id).update({
          avatarImagen: dataUrl,
          avatarEmoji: firebase.firestore.FieldValue.delete(),
        });
        actualizarAvatarCabeceras({ avatarImagen: dataUrl });
        modalMenu?.close();
        mostrarToast('¡Foto de perfil actualizada!', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo actualizar la foto de perfil', 'error');
      }
    }

    // Igual que en inicializarLogoAdulto: los botones son <label for="...">,
    // así que el navegador abre cámara/galería de forma nativa; aquí solo
    // reaccionamos al "change" para recortar y guardar el resultado.
    inputCamara?.addEventListener('change', (evento) => {
      const archivo = evento.target.files[0];
      evento.target.value = '';
      if (!archivo) return;
      abrirRecortadorFoto(archivo, guardarNuevaFoto);
    });

    inputGaleria?.addEventListener('change', (evento) => {
      const archivo = evento.target.files[0];
      evento.target.value = '';
      if (!archivo) return;
      abrirRecortadorFoto(archivo, guardarNuevaFoto);
    });
  }

  /* ================================================================
     10.2 MENÚ DE PERFIL (avatar + foto + cerrar sesión)
     ================================================================ */
  // Se abre al pulsar sobre el nombre/avatar de la cabecera en cualquier
  // pantalla de dashboard (hijo o padre). Desde aquí se puede elegir uno
  // de los 12 avatares, subir una foto propia, o cerrar la sesión.
  function abrirMenuPerfil() {
    if (!ESTADO.miembroActual) return;
    const modal = document.getElementById('modal-menu-perfil');
    const nombreEl = document.getElementById('nombre-menu-perfil');
    if (nombreEl) nombreEl.textContent = `Hola, ${ESTADO.miembroActual.nombre}`;
    modal?.showModal();
  }

  function inicializarMenuPerfil() {
    document.body.addEventListener('click', (evento) => {
      const disparador = evento.target.closest('[data-accion="abrir-menu-perfil"]');
      if (!disparador) return;
      evento.preventDefault();
      abrirMenuPerfil();
    });

    const modal = document.getElementById('modal-menu-perfil');

    document.getElementById('btn-cerrar-menu-perfil')?.addEventListener('click', () => modal?.close());

    document.getElementById('btn-cerrar-sesion-menu')?.addEventListener('click', () => {
      modal?.close();
      cerrarSesion();
    });

    // btn-cargar-imagen-menu es ahora un <label for="input-foto-perfil">,
    // así que el propio navegador abre el selector de archivos de forma
    // nativa al tocarlo — no hace falta (ni conviene) disparar click() por JS.

    document.getElementById('selector-avatar-menu')?.addEventListener('click', async (evento) => {
      const boton = evento.target.closest('.opcion-avatar-animal');
      if (!boton || !ESTADO.miembroActual || !ESTADO.familiaActual) return;
      const emoji = boton.dataset.emoji;
      try {
        await refFamilia().collection('miembros').doc(ESTADO.miembroActual.id).update({
          avatarEmoji: emoji,
          avatarImagen: firebase.firestore.FieldValue.delete(),
        });
        actualizarAvatarCabeceras({ avatarEmoji: emoji });
        modal?.close();
        mostrarToast('¡Avatar actualizado!', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo actualizar el avatar', 'error');
      }
    });

    modal?.addEventListener('click', (evento) => {
      const rect = modal.getBoundingClientRect();
      const dentro = evento.clientX >= rect.left && evento.clientX <= rect.right
        && evento.clientY >= rect.top && evento.clientY <= rect.bottom;
      if (!dentro) modal.close();
    });
  }

  /* ================================================================
   10.3 VERIFICACIÓN DE EMAIL (enlace nativo de Firebase Auth)
   ================================================================ */
const PANTALLA_VERIFICACION = 'pantalla-verificacion-email';
let timerVerificacion = null;
let timerReenvio = null;

// Firebase rechaza la "continue url" si la página se abre como file://.
// Solo la enviamos cuando la app corre en http(s).
function opcionesEnlaceCorreo() {
  if (!/^https?:$/.test(window.location.protocol)) return undefined;
  return { url: `${window.location.origin}${window.location.pathname}`, handleCodeInApp: false };
}

function enviarCorreoVerificacion(usuario) {
  return usuario.sendEmailVerification(opcionesEnlaceCorreo());
}

// Convierte la sesión anónima en una cuenta email/contraseña (mismo uid)
// y envía el correo de verificación.
async function registrarCuentaYEnviarVerificacion(email, password) {
  const auth = firebase.auth();
  let usuario = auth.currentUser;

  if (usuario && !usuario.isAnonymous && usuario.email === email) {
    // Reintento tras volver atrás en el formulario: reutilizamos la cuenta ya creada.
  } else if (usuario && usuario.isAnonymous) {
    const credencial = firebase.auth.EmailAuthProvider.credential(email, password);
    usuario = (await usuario.linkWithCredential(credencial)).user;
  } else {
    usuario = (await auth.createUserWithEmailAndPassword(email, password)).user;
  }

  await enviarCorreoVerificacion(usuario);
  return usuario;
}

function mensajeErrorAuth(error) {
  switch (error.code) {
    case 'auth/email-already-in-use':
    case 'auth/credential-already-in-use': return 'Ya existe una cuenta con ese email';
    case 'auth/invalid-email': return 'El email no es válido';
    case 'auth/weak-password': return 'La contraseña es demasiado débil (mínimo 6 caracteres)';
    case 'auth/operation-not-allowed': return 'Activa Email/contraseña en la consola de Firebase';
    case 'auth/too-many-requests': return 'Demasiados intentos. Espera unos minutos';
    case 'auth/invalid-continue-uri':
    case 'auth/unauthorized-continue-uri': return 'Abre la app desde http://localhost (o tu dominio autorizado), no como archivo';
    default: return 'No se pudo completar el registro. Inténtalo de nuevo.';
  }
}

function detenerPollingVerificacion() {
  clearInterval(timerVerificacion);
  timerVerificacion = null;
}

// Recarga el usuario desde el servidor y mira si ya pulsó el enlace.
async function comprobarEmailVerificado({ silencioso = false } = {}) {
  const usuario = firebase.auth().currentUser;
  if (!usuario) return false;

  await usuario.reload();

  if (usuario.emailVerified) {
    detenerPollingVerificacion();
    mostrarToast('¡Correo verificado!', 'exito');
    irAPantalla('pantalla-logo-adulto');
    return true;
  }
  if (!silencioso) mostrarToast('Todavía no hemos detectado la verificación. Pulsa el enlace del correo.', 'info');
  return false;
}

// Pulsar el enlace no dispara ningún evento en esta pestaña, así que
// consultamos cada pocos segundos mientras la pantalla está visible.
function iniciarPollingVerificacion() {
  detenerPollingVerificacion();
  timerVerificacion = setInterval(() => {
    if (ESTADO.pantallaActual !== PANTALLA_VERIFICACION) { detenerPollingVerificacion(); return; }
    comprobarEmailVerificado({ silencioso: true }).catch(() => {});
  }, 4000);
}

function bloquearReenvio(segundos = 60) {
  const boton = document.getElementById('btn-reenviar-verificacion');
  if (!boton) return;
  clearInterval(timerReenvio);
  let restante = segundos;
  boton.disabled = true;
  boton.textContent = `Reenviar correo (${restante}s)`;
  timerReenvio = setInterval(() => {
    restante -= 1;
    if (restante <= 0) {
      clearInterval(timerReenvio);
      boton.disabled = false;
      boton.textContent = 'Reenviar correo';
    } else {
      boton.textContent = `Reenviar correo (${restante}s)`;
    }
  }, 1000);
}

function inicializarVerificacionEmail() {
  document.getElementById('btn-comprobar-verificacion')?.addEventListener('click', async (evento) => {
    const boton = evento.currentTarget;
    boton.disabled = true;
    try {
      await comprobarEmailVerificado();
    } catch (error) {
      console.error(error);
      mostrarToast('No se pudo comprobar la verificación. Inténtalo de nuevo.', 'error');
    } finally {
      boton.disabled = false;
    }
  });

  document.getElementById('btn-reenviar-verificacion')?.addEventListener('click', async () => {
    const usuario = firebase.auth().currentUser;
    if (!usuario) return;
    try {
      await enviarCorreoVerificacion(usuario);
      mostrarToast('Correo reenviado', 'exito');
      bloquearReenvio();
    } catch (error) {
      console.error(error);
      mostrarToast(mensajeErrorAuth(error), 'error');
    }
  });
}

  /* ================================================================
     11. FORMULARIOS DE REGISTRO
     ================================================================ */
  function inicializarFormulariosBasicos() {
    document.querySelectorAll('.campo-form input').forEach((campo) => {
      campo.addEventListener('input', () => marcarCampoError(campo, false));
      if (campo.type === 'checkbox') campo.addEventListener('change', () => marcarCampoError(campo, false));
    });

    /* ---- Registro de hijo/a: paso 1 (datos) ---- */
    const formHijo = document.getElementById('form-registro-hijo');
    formHijo?.addEventListener('submit', (evento) => {
      evento.preventDefault(); // sin esto, el WebView recarga la página
      if (!validarFormulario(formHijo)) {
        mostrarToast('Revisa los campos marcados en rojo', 'error');
        return;
      }
      // Se guardan ahora porque el formulario se vacía al cambiar de pantalla.
      ESTADO.registroTemporalHijo = {
        nombre: document.getElementById('nombre-hijo').value.trim(),
        pin: document.getElementById('pin-nino').value,
        codigo: normalizarCodigo(document.getElementById('family-code-hijo').value),
      };
      irAPantalla('pantalla-elegir-avatar');
    });

    /* ---- Registro de hijo/a: paso 2 (avatar y alta) ---- */
    const botonCrearHijo = document.getElementById('btn-crear-perfil-hijo');
    botonCrearHijo?.addEventListener('click', async () => {
      const datos = ESTADO.registroTemporalHijo;
      if (!datos) {
        irAPantalla('pantalla-registro-hijo');
        return;
      }
      botonCrearHijo.disabled = true;
      try {
        const emoji = obtenerEmojiSeleccionado('selector-avatar-hijo');
        const resultado = await registrarHijo(datos.nombre, datos.pin, datos.codigo, emoji);
        if (!resultado) {
          mostrarToast('No encontramos ninguna familia con ese código', 'error');
          irAPantalla('pantalla-registro-hijo');
          return;
        }
        ESTADO.registroTemporalHijo = null;
        escucharEstadoAprobacion(resultado.familiaId, resultado.miembroId);
        pintarEspera('hijo');
        irAPantalla('pantalla-espera-aprobacion');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo crear el perfil. Inténtalo de nuevo.', 'error');
      } finally {
        botonCrearHijo.disabled = false;
      }
    });

const formAdulto = document.getElementById('form-registro-adulto');
formAdulto?.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const campoConfirmar = document.getElementById('password-adult-confirm');
  const coinciden = document.getElementById('password-adult').value === campoConfirmar.value;
  campoConfirmar.setCustomValidity(coinciden ? '' : 'No coinciden');
  if (!validarFormulario(formAdulto)) {
    mostrarToast('Revisa los campos marcados en rojo', 'error');
    return;
  }
  const datos = {
    nombre: document.getElementById('name-adult').value.trim(),
    email: document.getElementById('email-adult').value.trim(),
    password: document.getElementById('password-adult').value,
    avatarImagen: null,
  };

  const boton = formAdulto.querySelector('button[type="submit"]');
  boton.disabled = true;
  try {
    await registrarCuentaYEnviarVerificacion(datos.email, datos.password);
    ESTADO.registroTemporalAdulto = datos;

    document.getElementById('texto-email-verificacion').textContent = datos.email;
    irAPantalla(PANTALLA_VERIFICACION);
    bloquearReenvio();
    iniciarPollingVerificacion();
  } catch (error) {
    console.error(error);
    mostrarToast(mensajeErrorAuth(error), 'error');
  } finally {
    boton.disabled = false;
  }
});
  }
  /* ================================================================
     12. CASILLAS OTP Y PIN (auto-avance)
     ================================================================ */
  function inicializarCasillasAutoAvance(selector, alCompletar) {
    const grupos = new Map();
    document.querySelectorAll(selector).forEach((casilla) => {
      const contenedor = casilla.parentElement;
      if (!grupos.has(contenedor)) grupos.set(contenedor, []);
      grupos.get(contenedor).push(casilla);
    });

    grupos.forEach((casillas) => {
      casillas.forEach((casilla, indice) => {
        casilla.addEventListener('input', () => {
          casilla.value = casilla.value.replace(/[^0-9]/g, '').slice(0, 1);
          casilla.classList.toggle('lleno', casilla.value.length === 1);
          if (casilla.value && indice < casillas.length - 1) casillas[indice + 1].focus();
          const completo = casillas.every((c) => c.value.length === 1);
          if (completo && typeof alCompletar === 'function') alCompletar(casillas);
        });
        casilla.addEventListener('keydown', (evento) => {
          if (evento.key === 'Backspace' && !casilla.value && indice > 0) casillas[indice - 1].focus();
        });
      });
    });
  }

  /* ================================================================
     13. CREAR / UNIRSE A FAMILIA
     ================================================================ */

  /* ================================================================
     TUTORIAL GUIADO
     Recorre la app real resaltando cada elemento. Hay dos recorridos
     (padre/madre e hijo) y la bienvenida cambia según cómo se entró:
     'creador' (creó la familia), 'unido' (le aprobaron) o 'repaso'.
     ================================================================ */
  const claveTutorial = (id) => `familyneat_tutorial_${id}`;
  function tutorialVisto(id) {
    try { return !!localStorage.getItem(claveTutorial(id)); } catch { return true; }
  }
  function marcarTutorialVisto(id) {
    try { localStorage.setItem(claveTutorial(id), '1'); } catch { /* sin almacenamiento */ }
  }

  function pasosTutorial(rol, origen) {
    const nombre = ESTADO.miembroActual?.nombre || '';
    const conDinero = document.body.dataset.gestion !== 'puntos';
    const premio = conDinero ? 'dinero y Neats' : 'Neats';
    const INI = 'pantalla-padre-inicio';
    const TAR = 'pantalla-padre-tareas';
    const AJU = 'pantalla-padre-ajustes';

    if (rol === 'hijo') {
      const H = 'pantalla-tareas-hijo';
      const B = 'pantalla-banco-hijo';
      return [
        { p: H, t: `¡Hola, ${nombre}! 👋`,
          x: origen === 'repaso'
            ? 'Repasemos cómo funciona Family Neat.'
            : `Ya estás dentro. Aquí vas a ganar ${premio} ayudando en casa. Te cuento cómo funciona en un minuto.` },
        { p: H, s: ['#pantalla-tareas-hijo .contador-tareas', '#pantalla-tareas-hijo .cabecera-tareas-padre'], t: 'Tus tareas',
          x: 'Aquí aparecen las tareas que te ponen tus padres, con su fecha límite y su premio. El contador te dice cuántas llevas.' },
        { p: H, s: ['#pantalla-tareas-hijo .tareas > *', '#pantalla-tareas-hijo .tareas', '#pantalla-tareas-hijo .cabecera-tareas-padre'], t: 'Márcala al terminar',
          x: 'Cuando acabes una tarea, pulsa «Marcar como hecha». Tus padres la revisan: si está bien, recibes el premio; si no, te la devuelven para repetirla.' },
        { p: B, s: ['#pantalla-banco-hijo .resumen-saldos'], t: 'Mi Banco',
          x: conDinero ? 'Aquí ves tu dinero y tus Neats (puntos). Se suman cuando tus padres aprueban una tarea.'
            : 'Aquí ves tus Neats (puntos). Se suman cuando tus padres aprueban una tarea.' },
        { p: B, s: ['#btn-abrir-transferencia'], t: 'Transferencias',
          x: 'Si quieres pagar algo a tus padres o enviarles parte de tu saldo, hazlo aquí. Todo queda apuntado en «Últimos movimientos».' },
        { p: B, s: ['#pantalla-banco-hijo .lista-ranking', '#pantalla-banco-hijo .solo-puntos'], t: 'Ranking semanal',
          x: 'Mira cuántos Neats lleva cada hermano esta semana. Se reinicia el día y la hora que elijan tus padres y, si tus padres han puesto un premio, lo gana quien vaya primero.' },
        conDinero && { p: 'pantalla-objetivos-hijo', s: ['#btn-abrir-nuevo-objetivo'], t: 'Tus objetivos',
          x: 'Ponle nombre y precio a eso que quieres y mira cuánto te falta. ¡Ahorrar también es ganar!' },
        { p: H, s: ['#pantalla-tareas-hijo .perfil-header-btn'], t: 'Tu perfil',
          x: 'Toca tu nombre para cambiar tu avatar, subir una foto o cerrar sesión.' },
        { p: H, t: '¡A por ello! 🚀', x: 'Ya sabes lo básico. Empieza por tus tareas pendientes.' },
      ].filter(Boolean);
    }

    const intro = origen === 'creador'
      ? { t: `¡Bienvenido/a, ${nombre}! 👋`, x: 'Tu familia ya está creada y tú eres quien la administra. Te enseño lo básico en menos de un minuto.' }
      : origen === 'unido'
        ? { t: `¡Bienvenido/a a la familia, ${nombre}! 👋`, x: 'Ya te han aprobado. Ahora compartís hijos, tareas y ajustes: lo que hagas lo verá el resto de adultos.' }
        : { t: 'Repasemos Family Neat', x: 'Estos son los pasos básicos para organizar la casa en familia.' };
    return [
      { p: INI, ...intro },
      { p: INI, s: ['#pantalla-padre-inicio .codigo-familia-mini'], t: 'El código de tu familia',
        x: origen === 'unido'
          ? 'Este es el código de la familia. Cualquier adulto puede compartirlo para que se una alguien más. Cada solicitud tendrá que aprobarse.'
          : 'Compártelo con tus hijos y con tu pareja: con este código se unen a la familia. Tú decides quién entra.' },
      { p: INI, s: ['#btn-abrir-anadir-hijo'], t: 'Añade a tus hijos',
        x: 'Los hijos con móvil o tablet se unen solos con el código. Si aún no tienen dispositivo, añádelos tú aquí. Cuando lo tengan, podrán solicitarte acceso.' },
      { p: INI, s: ['#lista-hijos-inicio .tarjeta-hijo', '#lista-hijos-inicio', '#pantalla-padre-inicio .resumen-familia-titulo'], t: 'Tu familia de un vistazo',
        x: `Cada hijo tiene su tarjeta con su saldo (${conDinero ? 'dinero y Neats' : 'Neats'}). Toca una tarjeta para ver su resumen y usa + y − para darle un bonus o descontarle.` },
      { p: AJU, s: ['#pantalla-padre-ajustes a[href="#pantalla-padre-aprobaciones"]'], t: 'Gestión de la familia',
        x: 'Desde aquí apruebas a quien use el código y das acceso al hijo que estrene dispositivo. También puedes eliminar hijos: pulsa 🚫 junto a su nombre.' },
      { p: TAR, s: ['#btn-nueva-tarea'], t: 'Crea tareas',
        x: `Pulsa + para crear una tarea: elige hijo (o varios), estancia, fecha límite y premio (${premio}).` },
      { p: TAR, s: ['#filtro-tareas-padre'], t: 'Revisa lo que hacen',
        x: 'Cuando un hijo marca una tarea como hecha, pasa a «En revisión». Tú la apruebas y recibe su premio, o la rechazas y vuelve a pendiente.' },
      { p: AJU, s: ['#pantalla-padre-ajustes [data-abrir-modal="modal-automatizacion"]'], t: 'Tareas que se repiten',
        x: 'Crea una sola vez las tareas de siempre (hacer la cama, sacar la basura…) y se generarán solas.' },
      conDinero && { p: AJU, s: ['#tarjeta-modo-pago'], t: 'Cómo se paga',
        x: 'Elige entre pagar cada tarea por separado o dar una paga fija a cada hijo.' },
      { p: AJU, s: ['#pantalla-padre-ajustes [data-abrir-modal="modal-ajustes-recompensa"]'], t: 'Configuración del ranking',
        x: 'Elige qué día y a qué hora se cierra el ranking, el premio y si se avisa del ganador.' },
      { p: INI, s: ['#pantalla-padre-inicio .campana-header'], t: 'Tus avisos',
        x: 'La campana te avisa cuando un hijo termina una tarea o llega el día de la paga.' },
      { p: AJU, s: ['#btn-ver-tutorial'], t: '¡Listo! 🎉',
        x: 'Ya sabes lo básico. Puedes repetir este tutorial cuando quieras desde aquí.' },
    ].filter(Boolean);
  }

  let tutorial = null;
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const visibleConTamano = (el) => { const r = el.getBoundingClientRect(); return r.width > 8 && r.height > 8; };
  function buscarObjetivoTutorial(selectores) {
    for (const s of selectores || []) {
      const el = document.querySelector(s);
      if (el && visibleConTamano(el)) return el;
    }
    return null;
  }

  function posicionarTutorial() {
    if (!tutorial) return;
    const { raiz, foco, caja } = tutorial.dom;
    const el = buscarObjetivoTutorial(tutorial.pasos[tutorial.i].s);
    const alto = window.innerHeight;
    const hCaja = caja.offsetHeight;
    if (!el) {
      raiz.classList.add('sin-foco');
      foco.style.display = 'none';
      caja.style.top = `${Math.max(16, (alto - hCaja) / 2)}px`;
      return;
    }
    raiz.classList.remove('sin-foco');
    foco.style.display = '';
    const r = el.getBoundingClientRect();
    const m = 6;
    foco.style.top = `${r.top - m}px`;
    foco.style.left = `${r.left - m}px`;
    foco.style.width = `${r.width + m * 2}px`;
    foco.style.height = `${r.height + m * 2}px`;
    const debajo = alto - r.bottom;
    let top;
    if (debajo >= hCaja + 28) top = r.bottom + 16;
    else if (r.top >= hCaja + 28) top = r.top - hCaja - 16;
    else top = Math.max(16, alto - hCaja - 16);
    caja.style.top = `${top}px`;
  }

  async function mostrarPasoTutorial(i) {
    const t = tutorial;
    if (!t) return;
    t.i = i;
    const ficha = ++t.turno;
    const paso = t.pasos[i];
    const { titulo, texto, prog, ant, sig } = t.dom;
    titulo.textContent = paso.t;
    texto.textContent = paso.x;
    prog.textContent = `${i + 1} / ${t.pasos.length}`;
    ant.hidden = i === 0;
    sig.textContent = i === t.pasos.length - 1 ? '¡Entendido!' : 'Siguiente';
    if (paso.p) irAPantalla(paso.p);
    await esperar(180);
    if (!tutorial || ficha !== t.turno) return;
    const el = buscarObjetivoTutorial(paso.s);
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'auto' }); await esperar(60); }
    if (!tutorial || ficha !== t.turno) return;
    posicionarTutorial();
    sig.focus({ preventScroll: true });
  }

  function cerrarTutorial(completo) {
    const t = tutorial;
    if (!t) return;
    tutorial = null;
    window.removeEventListener('resize', t.alMover);
    window.removeEventListener('scroll', t.alMover, true);
    document.removeEventListener('keydown', t.alTeclear, true);
    t.dom.raiz.remove();
    const app = document.getElementById('app');
    if (app) app.inert = false;
    if (ESTADO.miembroActual?.id) marcarTutorialVisto(ESTADO.miembroActual.id);
    irAPantalla(t.rol === 'hijo' ? 'pantalla-tareas-hijo' : 'pantalla-padre-inicio');
    if (completo) mostrarToast('¡Tutorial completado!', 'exito');
  }

  function empezarTutorial(rol, origen = 'repaso') {
    if (tutorial) return;
    const pasos = pasosTutorial(rol, origen);
    const raiz = document.createElement('div');
    raiz.id = 'tour';
    raiz.innerHTML = `
      <div id="tour-foco"></div>
      <div id="tour-caja" role="dialog" aria-modal="true" aria-labelledby="tour-titulo" aria-describedby="tour-texto">
        <h2 id="tour-titulo"></h2>
        <p id="tour-texto"></p>
        <div>
          <span id="tour-prog" aria-live="polite"></span>
          <span class="tour-botones">
            <button type="button" id="tour-saltar">Saltar</button>
            <button type="button" id="tour-ant">Atrás</button>
            <button type="button" id="tour-sig">Siguiente</button>
          </span>
        </div>
      </div>`;
    document.body.appendChild(raiz);
    const q = (id) => raiz.querySelector(id);
    const dom = { raiz, foco: q('#tour-foco'), caja: q('#tour-caja'), titulo: q('#tour-titulo'), texto: q('#tour-texto'), prog: q('#tour-prog'), ant: q('#tour-ant'), sig: q('#tour-sig') };
    let pendiente = false;
    const alMover = () => {
      if (pendiente) return;
      pendiente = true;
      requestAnimationFrame(() => { pendiente = false; posicionarTutorial(); });
    };
    const siguiente = () => {
      if (!tutorial) return;
      if (tutorial.i >= tutorial.pasos.length - 1) cerrarTutorial(true);
      else mostrarPasoTutorial(tutorial.i + 1);
    };
    const anterior = () => { if (tutorial && tutorial.i > 0) mostrarPasoTutorial(tutorial.i - 1); };
    const alTeclear = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); cerrarTutorial(false); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); siguiente(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); anterior(); }
      else if (e.key === 'Tab') {
        const botones = Array.from(dom.caja.querySelectorAll('button')).filter((b) => !b.hidden);
        const primero = botones[0];
        const ultimo = botones[botones.length - 1];
        if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
        else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
      }
    };
    tutorial = { rol, origen, pasos, i: 0, turno: 0, dom, alMover, alTeclear };
    dom.sig.addEventListener('click', siguiente);
    dom.ant.addEventListener('click', anterior);
    dom.raiz.querySelector('#tour-saltar').addEventListener('click', () => cerrarTutorial(false));
    window.addEventListener('resize', alMover);
    window.addEventListener('scroll', alMover, true);
    document.addEventListener('keydown', alTeclear, true);
    const app = document.getElementById('app');
    if (app) app.inert = true;
    mostrarPasoTutorial(0);
  }

  // Lo abre solo en el primer acceso de una cuenta nueva (en este dispositivo).
  function tutorialAutomatico(rol, origen) {
    const id = ESTADO.miembroActual?.id;
    if (!id || tutorialVisto(id)) return;
    setTimeout(() => { if (ESTADO.miembroActual?.id === id) empezarTutorial(rol, origen); }, 700);
  }

  document.addEventListener('click', (evento) => {
    if (!evento.target.closest('[data-accion="ver-tutorial"]')) return;
    document.getElementById('modal-menu-perfil')?.close();
    const rol = ESTADO.miembroActual?.rol === 'hijo' ? 'hijo' : 'padre';
    setTimeout(() => empezarTutorial(rol, 'repaso'), 150);
  });

  // Pantalla de espera: explica qué está pasando mientras alguien aprueba la solicitud.
  function pintarEspera(rol) {
    const poner = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const esHijo = rol === 'hijo';
    poner('espera-titulo', '¡Solicitud enviada! 👋');
    poner('espera-texto', esHijo
      ? 'Tus padres recibirán un aviso en su app. En cuanto te aprueben, entrarás tú solo.'
      : 'Un administrador de la familia debe aprobarte para que puedas entrar.');
    const pasos = esHijo
      ? ['Pídeles que abran Family Neat y vayan a Ajustes → Gestión de la familia.',
         'Cuando te aprueben verás tus tareas, tu banco y el ranking.',
         'Cada tarea que hagas y ellos aprueben te dará su premio.']
      : ['Pídele que abra Family Neat y vaya a Ajustes → Gestión de la familia.',
         'Cuando te apruebe entrarás automáticamente, sin hacer nada.',
         'Tendrás acceso a los mismos hijos, tareas y ajustes que él o ella.'];
    const lista = document.getElementById('espera-pasos');
    if (lista) lista.innerHTML = pasos.map((p) => `<li>${p}</li>`).join('');
  }

  function inicializarModalesFamilia() {
    const modalCrear = document.getElementById('modal-crear');
    const modalUnirse = document.getElementById('modal-unirse');
    const vistaFormulario = document.getElementById('vista-crear-formulario');
    const vistaExito = document.getElementById('vista-crear-exito');

    const selectorGestion = document.getElementById('selector-gestion-familia');
    const fijarGestion = (modo) => {
      selectorGestion?.querySelectorAll('.opcion-gestion').forEach((op) => {
        const activo = op.dataset.gestion === modo;
        op.classList.toggle('activo', activo);
        op.setAttribute('aria-checked', String(activo));
      });
    };
    selectorGestion?.addEventListener('click', (evento) => {
      const opcion = evento.target.closest('.opcion-gestion');
      if (opcion) fijarGestion(opcion.dataset.gestion);
    });

    document.getElementById('btn-abrir-crear')?.addEventListener('click', () => {
      fijarGestion('ambos');
      vistaFormulario.style.display = 'block';
      vistaExito.style.display = 'none';
      modalCrear?.showModal();
    });
    document.getElementById('btn-cerrar-crear')?.addEventListener('click', () => modalCrear?.close());
    document.getElementById('btn-abrir-unirse')?.addEventListener('click', () => modalUnirse?.showModal());
    document.getElementById('btn-cerrar-unirse')?.addEventListener('click', () => modalUnirse?.close());

    document.getElementById('form-crear-familia')?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const nombre = document.getElementById('name-family').value.trim();
      const boton = evento.target.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        const modoGestion = selectorGestion?.querySelector('.opcion-gestion.activo')?.dataset.gestion || 'ambos';
        const codigo = await crearFamiliaConAdulto(nombre, modoGestion);
        const titulo = document.getElementById('titulo-saludo-familia');
        if (titulo) titulo.textContent = `¡Hola, ${nombre}! 👋`;
        document.getElementById('texto-codigo-generado').textContent = `NEAT-${codigo}`;
        vistaFormulario.style.display = 'none';
        vistaExito.style.display = 'block';
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo crear la familia. Inténtalo de nuevo.', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    document.getElementById('btn-cerrar-exito-crear')?.addEventListener('click', () => {
      modalCrear.close();
      mostrarToast('¡Familia creada!', 'exito');
      iniciarSesionPadre();
      irAPantalla('pantalla-padre-inicio');
      tutorialAutomatico('padre', 'creador');
    });

    document.getElementById('form-unirse-familia')?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const campoCodigo = document.getElementById('code-family');
      const codigo = normalizarCodigo(campoCodigo.value);
      const boton = evento.target.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        const resultado = await unirsePadreAFamilia(codigo);
        if (!resultado) {
          mostrarToast('No encontramos ninguna familia con ese código', 'error');
          return;
        }
        escucharEstadoAprobacion(resultado.familiaId, resultado.miembroId);
        modalUnirse.close();
        mostrarToast('¡Solicitud enviada a la familia!', 'exito');
        pintarEspera('padre');
        irAPantalla('pantalla-espera-aprobacion');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo completar la solicitud. Inténtalo de nuevo.', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    [modalCrear, modalUnirse].forEach((modal) => {
      modal?.addEventListener('click', (evento) => {
        const rect = modal.getBoundingClientRect();
        const dentro = evento.clientX >= rect.left && evento.clientX <= rect.right
          && evento.clientY >= rect.top && evento.clientY <= rect.bottom;
        if (!dentro) modal.close();
      });
    });
  }

  /* ================================================================
     14. LOGIN POR PERFILES
     ================================================================ */
  function renderizarMiembrosGrid(miembros) {
    const grid = document.getElementById('grid-miembros');
    if (!grid) return;
    grid.innerHTML = miembros.map((m) => `
      <button type="button" class="perfil-card" data-miembro="${m.id}">
        ${avatarHTML(m)}
        <span class="nombre-perfil">${m.nombre}</span>
        <span class="rol-perfil">${m.rol === 'padre' ? 'Padre/Madre' : 'Hijo/a'}</span>
      </button>`).join('');
  }

  function inicializarLoginPerfiles() {
    const paso1 = document.getElementById('paso-1');
    const paso2 = document.getElementById('paso-2');
    const modalLogin = document.getElementById('modal-login');
    let miembrosEncontrados = [];
    let familiaEncontrada = null;

    document.getElementById('btn-buscar')?.addEventListener('click', async () => {
      const campoCodigo = document.getElementById('code-family-search');
      const codigo = normalizarCodigo(campoCodigo?.value);
      const boton = document.getElementById('btn-buscar');
      if (!codigo) {
        mostrarToast('Escribe el código de tu familia', 'error');
        return;
      }
      const esperaCodigo = minutosBloqueado('fn_busquedas');
      if (esperaCodigo) {
        mostrarToast(`Demasiados intentos. Espera ${esperaCodigo} min`, 'error');
        return;
      }
      boton.disabled = true;
      try {
        const familia = await buscarFamiliaPorCodigo(codigo);
        if (!familia) {
          registrarFallo('fn_busquedas', 8, 10);
          mostrarToast('No encontramos ninguna familia con ese código', 'error');
          return;
        }
        limpiarFallos('fn_busquedas');
        ESTADO.familiaActual = { id: familia.id, nombre: familia.nombre, codigo: familia.codigo };
        familiaEncontrada = ESTADO.familiaActual;
        miembrosEncontrados = await cargarMiembros(familia.id);
        renderizarMiembrosGrid(miembrosEncontrados);
        paso1?.classList.add('oculto');
        paso2?.classList.add('activo');
        mostrarToast('¡Familia encontrada!', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo buscar la familia. Inténtalo de nuevo.', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    document.getElementById('btn-atras-paso1')?.addEventListener('click', () => {
      paso2?.classList.remove('activo');
      paso1?.classList.remove('oculto');
      const campoCodigo = document.getElementById('code-family-search');
      if (campoCodigo) campoCodigo.value = '';
    });

    document.getElementById('grid-miembros')?.addEventListener('click', (evento) => {
      const tarjeta = evento.target.closest('.perfil-card');
      if (!tarjeta) return;
      const miembro = miembrosEncontrados.find((m) => m.id === tarjeta.dataset.miembro);
      abrirModalLogin(miembro);
    });

    document.getElementById('btn-cerrar-modal')?.addEventListener('click', () => modalLogin?.close());

    const formAuth = document.getElementById('form-autenticacion');
    formAuth?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const miembro = ESTADO.perfilSeleccionado;
      if (!miembro || (miembro.rol === 'hijo' && miembro.sinDispositivo)) return;

      const esHijo = miembro.rol === 'hijo';
      const secreto = esHijo
        ? Array.from(document.querySelectorAll('#modo-pin .pin-box')).map((c) => c.value).join('')
        : document.getElementById('input-pass-normal').value;

      const claveIntentos = `fn_intentos_${miembro.id}`;
      const espera = minutosBloqueado(claveIntentos);
      if (espera) {
        mostrarToast(`Demasiados intentos. Espera ${espera} min`, 'error');
        return;
      }
      const hashIntroducido = await hashTexto(secreto);
      if (hashIntroducido !== miembro.secretoHash) {
        registrarFallo(claveIntentos, 5, 5);
        mostrarToast(esHijo ? 'PIN incorrecto' : 'Contraseña incorrecta', 'error');
        return;
      }
      limpiarFallos(claveIntentos);
      if (!miembro.aprobado) {
        mostrarToast('Esta cuenta todavía está pendiente de aprobación', 'error');
        return;
      }

      modalLogin?.close();
      if (!ESTADO.familiaActual && familiaEncontrada) ESTADO.familiaActual = familiaEncontrada;
      ESTADO.miembroActual = { id: miembro.id, nombre: miembro.nombre, rol: miembro.rol };
      if (esHijo) {
        mostrarToast(`¡Hola, ${miembro.nombre}!`, 'exito');
        iniciarSesionHijo();
        irAPantalla('pantalla-tareas-hijo');
        if (Date.now() - (miembro.creadoEn?.toMillis?.() || 0) < 3 * 86400000) tutorialAutomatico('hijo', 'unido');
      } else {
        mostrarToast(`¡Bienvenido/a, ${miembro.nombre}!`, 'exito');
        iniciarSesionPadre();
        irAPantalla('pantalla-padre-inicio');
        if (Date.now() - (miembro.creadoEn?.toMillis?.() || 0) < 3 * 86400000) tutorialAutomatico('padre', 'unido');
        // Si había un cambio de correo ya confirmado, se guarda ahora.
        iniciarSesionCuenta(miembro.id, secreto)
          .then(() => cargarEmailCuenta())
          .then(() => {
            if (ESTADO.cuentaInfo?.pendiente) { ESTADO.passwordEmailPendiente = secreto; intentosComprobarEmail = 0; }
          })
          .catch((e) => console.warn(e.code || e.message));
      }
    });
  }

  function abrirModalLogin(miembro) {
    if (!miembro) return;
    ESTADO.perfilSeleccionado = miembro;
    const modal = document.getElementById('modal-login');
    const modoPin = document.getElementById('modo-pin');
    const modoPassword = document.getElementById('modo-password');
    const botonEntrar = document.getElementById('btn-entrar-modal');
    const nombreEl = document.getElementById('modal-nombre');
    const emojiEl = document.getElementById('modal-emoji');
    const instruccionEl = document.getElementById('modal-instruccion');
    const botonMostrarPin = document.querySelector('.btn-mostrar-pin-boxes');

    nombreEl.textContent = `Hola, ${miembro.nombre}`;
    const botonSolicitar = document.getElementById('btn-solicitar-acceso');
    const enlaceAyuda = document.getElementById('btn-olvide-secreto');
    const sinAcceso = miembro.rol === 'hijo' && !!miembro.sinDispositivo;
    botonSolicitar.style.display = sinAcceso ? 'inline-flex' : 'none';
    if (enlaceAyuda) enlaceAyuda.style.display = sinAcceso ? 'none' : '';

    // Ocultamos los tres modos y el botón "Entrar" por defecto; solo se
    // muestra el que corresponda al tipo de cuenta de este perfil.
    modoPin.style.display = 'none';
    modoPassword.style.display = 'none';
    if (botonMostrarPin) botonMostrarPin.style.display = 'none';
    if (botonEntrar) botonEntrar.style.display = 'inline-flex';

    if (sinAcceso) {
      emojiEl.textContent = miembro.avatarEmoji || '🔐';
      instruccionEl.textContent = '¿Este es tu dispositivo? Pide acceso a tu padre o madre.';
      if (botonEntrar) botonEntrar.style.display = 'none';
    } else if (miembro.rol === 'hijo') {
      emojiEl.textContent = miembro.avatarEmoji || '🔐';
      instruccionEl.textContent = 'Introduce tu PIN de 4 dígitos para entrar.';
      modoPin.style.display = 'flex';
      if (botonMostrarPin) botonMostrarPin.style.display = 'block';
      modoPin.querySelectorAll('.pin-box').forEach((c) => { c.value = ''; c.type = 'password'; c.classList.remove('lleno'); });
      if (botonMostrarPin) botonMostrarPin.textContent = '👁️ Mostrar PIN';
      setTimeout(() => modoPin.querySelector('.pin-box')?.focus(), 150);
    } else {
      emojiEl.textContent = '⚡';
      instruccionEl.textContent = 'Introduce tu contraseña para entrar.';
      modoPassword.style.display = 'block';
      const inputPass = document.getElementById('input-pass-normal');
      if (inputPass) { inputPass.value = ''; inputPass.type = 'password'; }
      setTimeout(() => document.getElementById('input-pass-normal')?.focus(), 150);
    }
    const enlaceOlvido = document.getElementById('btn-olvide-secreto');
    if (enlaceOlvido) enlaceOlvido.textContent = miembro.rol === 'hijo' ? '¿Olvidaste tu PIN?' : '¿Olvidaste tu contraseña?';
    modal.showModal();
  }

  /* ================================================================
     15. PANTALLAS DEL PADRE — interacciones
     ================================================================ */
  function inicializarAjustesPadre() {
    function copiarCodigo(idTexto) {
      const textoCompleto = document.getElementById(idTexto)?.textContent || '';
      const codigoSoloNumeros = textoCompleto.replace('NEAT-', '').trim();
      navigator.clipboard?.writeText(codigoSoloNumeros).then(() => {
        mostrarToast('¡Código copiado al portapapeles!', 'exito');
      }).catch(() => {
        mostrarToast(codigoSoloNumeros, 'info');
      });
    }

    document.getElementById('btn-copiar-codigo-ajustes')?.addEventListener('click', () => {
      copiarCodigo('texto-codigo-familia-ajustes');
    });

    const formNombreFamilia = document.getElementById('form-ajustes-nombre-familia');
    formNombreFamilia?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!validarFormulario(formNombreFamilia)) {
        mostrarToast('Escribe un nombre para la familia', 'error');
        return;
      }
      const nuevoNombre = document.getElementById('ajustes-nombre-familia').value.trim();
      const boton = formNombreFamilia.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        await db.collection('familias').doc(ESTADO.familiaActual.id).update({ nombre: nuevoNombre });
        ESTADO.familiaActual.nombre = nuevoNombre;
        mostrarToast('Nombre de familia actualizado', 'exito');
        document.getElementById('modal-ajustes-familia')?.close();
        actualizarResumenAjustes();
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo actualizar el nombre', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    const formUsuario = document.getElementById('form-ajustes-usuario');
    formUsuario?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const nombre = document.getElementById('ajustes-nombre-usuario').value.replace(/[<>"]/g, '').trim();
      if (!validarFormulario(formUsuario) || !nombre) {
        mostrarToast('Escribe tu nombre', 'error');
        return;
      }
      const boton = formUsuario.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        await refFamilia().collection('miembros').doc(ESTADO.miembroActual.id).update({ nombre });
        ESTADO.miembroActual.nombre = nombre;
        guardarSesion();
        ponerNombreEnCabeceras(PANTALLAS_DASHBOARD_PADRE, nombre);
        actualizarResumenAjustes();
        document.getElementById('modal-ajustes-usuario')?.close();
        mostrarToast('Nombre actualizado', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo actualizar el nombre', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    const formEmail = document.getElementById('form-ajustes-email');
    formEmail?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!validarFormulario(formEmail)) return;
      const nuevo = document.getElementById('ajustes-email-nuevo').value.trim().toLowerCase();
      const password = document.getElementById('ajustes-email-password').value;
      const boton = formEmail.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        const { user } = await iniciarSesionCuenta(ESTADO.miembroActual.id, password);
        if (user.email === nuevo) {
          mostrarToast('Ese ya es tu correo', 'info');
        } else {
          await user.verifyBeforeUpdateEmail(nuevo, opcionesEnlaceCorreo());
          await db.collection('cuentas').doc(user.uid).update({ emailPendiente: nuevo });
          ESTADO.passwordEmailPendiente = password; // solo en memoria, para detectar la confirmación
          intentosComprobarEmail = 0;
          mostrarToast(`Te hemos enviado un enlace a ${nuevo}`, 'exito');
        }
        document.getElementById('modal-ajustes-email')?.close();
        await cargarEmailCuenta();
      } catch (error) {
        console.error(error);
        mostrarToast(error.code === 'auth/email-already-in-use'
          ? 'Ese correo ya se usa en otra cuenta'
          : mensajeErrorRecuperacion(error), 'error');
      } finally {
        boton.disabled = false;
      }
    });

    const formPassword = document.getElementById('form-ajustes-password');
    formPassword?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!validarFormulario(formPassword)) {
        mostrarToast('Revisa los campos marcados en rojo', 'error');
        return;
      }
      const passwordActual = document.getElementById('ajustes-password-actual').value;
      const passwordNueva = document.getElementById('ajustes-password-nueva').value;
      const boton = formPassword.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        const miembroRef = db.collection('familias').doc(ESTADO.familiaActual.id)
          .collection('miembros').doc(ESTADO.miembroActual.id);
        const miembroDoc = await miembroRef.get();
        const hashActual = await hashTexto(passwordActual);
        if (!miembroDoc.exists || hashActual !== miembroDoc.data().secretoHash) {
          mostrarToast('La contraseña actual no es correcta', 'error');
          return;
        }
        const hashNuevo = await hashTexto(passwordNueva);
        await miembroRef.update({ secretoHash: hashNuevo });
        await sincronizarPasswordFirebase(passwordActual, passwordNueva);
        mostrarToast('Contraseña actualizada', 'exito');
        formPassword.reset();
        document.getElementById('modal-ajustes-password')?.close();
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo cambiar la contraseña', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    document.getElementById('btn-cerrar-sesion-ajustes')?.addEventListener('click', () => {
      cerrarSesion();
    });

    document.getElementById('selector-modo-pago')?.addEventListener('click', (evento) => {
      const chip = evento.target.closest('.chip-tipo');
      if (!chip) return;
      document.querySelectorAll('#selector-modo-pago .chip-tipo').forEach((c) => c.classList.remove('activo'));
      chip.classList.add('activo');
      const camposPagaFija = document.getElementById('campos-paga-fija');
      if (camposPagaFija) camposPagaFija.style.display = chip.dataset.modo === 'paga' ? 'block' : 'none';
    });

    document.getElementById('btn-guardar-modo-pago')?.addEventListener('click', async (evento) => {
      const boton = evento.currentTarget;
      const chipActivo = document.querySelector('#selector-modo-pago .chip-tipo.activo');
      const modo = chipActivo?.dataset.modo || 'tarea';
      boton.disabled = true;
      try {
        const lote = db.batch();
        lote.update(refFamilia(), { modoPago: modo });
        document.querySelectorAll('#lista-pagas-hijos .fila-paga').forEach((fila) => {
          lote.update(refFamilia().collection('miembros').doc(fila.dataset.id), {
            pagaImporte: Math.max(0, parseFloat(fila.querySelector('input').value) || 0),
            pagaFrecuencia: fila.querySelector('select').value,
          });
        });
        await lote.commit();
        mostrarToast('Modo de pago guardado', 'exito');
        document.getElementById('modal-ajustes-pago')?.close();
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo guardar el modo de pago', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    document.getElementById('btn-guardar-recompensa')?.addEventListener('click', async (evento) => {
      const boton = evento.currentTarget;
      const recompensa = document.getElementById('ajustes-recompensa-texto').value.trim();
      const config = {
        rankingDia: Number(document.getElementById('ajustes-ranking-dia').value),
        // El servidor revisa cada cuarto de hora.
        rankingHora: (document.getElementById('ajustes-ranking-hora').value || '00:00')
          .replace(/:(\d\d).*/, (_, m) => `:${String(m - (m % 15)).padStart(2, '0')}`),
        rankingAvisar: document.getElementById('ajustes-ranking-avisar').checked,
      };

      boton.disabled = true;
      try {
        // Cambiar el día o la hora no reinicia los puntos que ya llevan.
        const id = obtenerIdSemanaActual(config);
        await db.collection('familias').doc(ESTADO.familiaActual.id).update({
          ...config,
          semanaRankingId: id,
          recompensaSemanal: recompensa,
          recompensaSemanaId: id,
        });
        Object.assign(ESTADO.familiaActual, config);
        mostrarToast('Configuración del ranking guardada', 'exito');
        document.getElementById('modal-ajustes-recompensa')?.close();
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo guardar la configuración', 'error');
      } finally {
        boton.disabled = false;
      }
    });
  }

  function inicializarPanelPadre() {
    document.getElementById('btn-copiar-codigo')?.addEventListener('click', () => {
      const textoCompleto = document.getElementById('texto-codigo-familia')?.textContent || '';
      const codigoSoloNumeros = textoCompleto.replace('NEAT-', '').trim();
      navigator.clipboard?.writeText(codigoSoloNumeros).then(() => {
        mostrarToast('¡Código copiado al portapapeles!', 'exito');
      }).catch(() => {
        mostrarToast(codigoSoloNumeros, 'info');
      });
    });

    document.getElementById('filtro-tareas-padre')?.addEventListener('click', (evento) => {
      const boton = evento.target.closest('.filtro-tab');
      if (!boton) return;
      document.querySelectorAll('#filtro-tareas-padre .filtro-tab').forEach((b) => b.classList.remove('activo'));
      boton.classList.add('activo');
      ESTADO.filtroTareasPadre = boton.dataset.filtro;
      renderizarTareasPadre();
    });

    const desplegable = document.getElementById('desplegable-hijo');
    const botonDesplegable = desplegable?.querySelector('.desplegable-boton');
    const listaDesplegable = desplegable?.querySelector('.desplegable-lista');
    const cerrarDesplegable = () => {
      if (!listaDesplegable) return;
      listaDesplegable.hidden = true;
      botonDesplegable.setAttribute('aria-expanded', 'false');
    };
    botonDesplegable?.addEventListener('click', () => {
      const abrir = listaDesplegable.hidden;
      listaDesplegable.hidden = !abrir;
      botonDesplegable.setAttribute('aria-expanded', String(abrir));
    });
    listaDesplegable?.addEventListener('click', (evento) => {
      const opcion = evento.target.closest('[data-hijo]');
      if (!opcion) return;
      ESTADO.filtroHijoPadre = opcion.dataset.hijo;
      cerrarDesplegable();
      renderizarFiltroHijos(ESTADO.opcionesFiltroHijos.filter((h) => h.id !== 'todos'));
    });
    document.addEventListener('click', (evento) => { if (desplegable && !desplegable.contains(evento.target)) cerrarDesplegable(); });
    desplegable?.addEventListener('keydown', (evento) => {
      if (evento.key === 'Escape') { cerrarDesplegable(); botonDesplegable.focus(); }
    });

    document.getElementById('btn-exportar-completadas')?.addEventListener('click', () => {
      exportarTareasCompletadas();
    });

    const modalNuevaTarea = document.getElementById('modal-nueva-tarea');
    // Fuera de su pantalla, para poder abrirlo también desde Inicio.
    if (modalNuevaTarea) document.getElementById('app').appendChild(modalNuevaTarea);
    let tareaEditada = null;
    const textosModalTarea = (titulo, boton) => {
      modalNuevaTarea.querySelector('h2').textContent = titulo;
      modalNuevaTarea.querySelector('button[type="submit"]').textContent = boton;
    };
    const abrirEdicion = (evento) => {
      const enlace = evento.target.closest('[data-editar]');
      if (!enlace) return;
      const tarea = ESTADO.tareasFamiliaCache.find((t) => t.id === enlace.dataset.editar);
      if (!tarea) return;
      poblarSelectHijos(ESTADO.hijosFamiliaCache);
      tareaEditada = tarea;
      modalNuevaTarea.dataset.editando = '1';
      document.getElementById('fecha-nueva-tarea').removeAttribute('min');
      actualizarHijosExtra();
      reiniciarOpcionesTarea(true);
      const poner = (id, valor) => { document.getElementById(id).value = valor; };
      poner('titulo-nueva-tarea', tarea.titulo);
      poner('hijo-nueva-tarea', tarea.miembroId);
      poner('estancia-nueva-tarea', tarea.estancia);
      const estancia = document.getElementById('estancia-nueva-tarea');
      if (!estancia.value) estancia.selectedIndex = 0;
      poner('dinero-nueva-tarea', tarea.dinero || 0);
      poner('puntos-nueva-tarea', tarea.puntos || 0);
      poner('fecha-nueva-tarea', tarea.fecha || '');
      poner('hora-nueva-tarea', tarea.hora || '20:00');
      document.getElementById('extra-nueva-tarea').checked = !!tarea.extra;
      poner('importe-extra-tarea', tarea.extra ? tarea.dinero : '');
      poner('destino-extra-tarea', tarea.extra || 'paga');
      actualizarCampoDineroNuevaTarea();
      textosModalTarea('Editar tarea', 'Guardar cambios');
      modalNuevaTarea.showModal();
    };
    document.getElementById('lista-tareas-padre')?.addEventListener('click', abrirEdicion);
    document.getElementById('lista-tareas-modal-hijo')?.addEventListener('click', abrirEdicion);
    modalNuevaTarea?.addEventListener('close', () => {
      delete modalNuevaTarea.dataset.editando;
      if (!tareaEditada) return;
      tareaEditada = null;
      document.getElementById('form-nueva-tarea').reset();
      textosModalTarea('Nueva tarea', 'Crear tarea');
      actualizarCampoDineroNuevaTarea();
    });
    document.getElementById('btn-nueva-tarea')?.addEventListener('click', () => {
      const hijosAprobados = ESTADO.hijosFamiliaCache.filter((h) => h.aprobado);
      if (hijosAprobados.length === 0) {
        mostrarToast('Todavía no tienes hijos aprobados en tu familia', 'error');
        return;
      }
      poblarSelectHijos(hijosAprobados);
      const campoFecha = document.getElementById('fecha-nueva-tarea');
      if (campoFecha) {
        campoFecha.min = hoyLocal();
        if (!campoFecha.value || campoFecha.value < campoFecha.min) campoFecha.value = hoyLocal();
      }
      delete modalNuevaTarea.dataset.editando;
      reiniciarOpcionesTarea(false);
      actualizarHijosExtra();
      actualizarCampoDineroNuevaTarea();
      modalNuevaTarea?.showModal();
    });
    document.getElementById('hijo-nueva-tarea')?.addEventListener('change', actualizarHijosExtra);
    document.getElementById('btn-cerrar-nueva-tarea')?.addEventListener('click', () => modalNuevaTarea?.close());
    modalNuevaTarea?.addEventListener('click', (evento) => {
      const rect = modalNuevaTarea.getBoundingClientRect();
      const dentro = evento.clientX >= rect.left && evento.clientX <= rect.right
        && evento.clientY >= rect.top && evento.clientY <= rect.bottom;
      if (!dentro && evento.target === modalNuevaTarea) modalNuevaTarea.close();
    });

    document.getElementById('extra-nueva-tarea')?.addEventListener('change', (evento) => {
      actualizarCampoDineroNuevaTarea();
      // La explicación sale solo la primera vez en este dispositivo.
      if (!evento.target.checked || localStorage.getItem('familyneat_info_adicional')) return;
      localStorage.setItem('familyneat_info_adicional', '1');
      const cancelar = document.getElementById('confirmar-cancelar');
      cancelar.hidden = true;
      confirmarEnApp('Las tareas adicionales son encargos extra, fuera de las tareas de siempre. Tienen su propio premio, que se suma a la paga. Puedes pagarlo al aprobar la tarea o junto con la próxima paga.',
        { titulo: 'Tarea Adicional', aceptar: 'Entendido' }).then(() => { cancelar.hidden = false; });
    });

    document.getElementById('form-nueva-tarea')?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const selectHijo = document.getElementById('hijo-nueva-tarea');
      const marcados = Array.from(document.querySelectorAll('#hijos-extra-nueva-tarea input:checked'));
      if (!tareaEditada && !marcados.length) { mostrarToast('Elige al menos un hijo', 'error'); return; }
      const opcionElegida = tareaEditada
        ? selectHijo.options[selectHijo.selectedIndex]
        : { value: marcados[0].value, dataset: marcados[0].dataset };
      const repetir = !tareaEditada && document.getElementById('repetir-nueva-tarea').checked;
      const dias = Array.from(document.querySelectorAll('#dias-repetir-tarea .activo')).map((c) => Number(c.dataset.dia));
      if (repetir && !dias.length) { mostrarToast('Elige al menos un día', 'error'); return; }
      const boton = evento.target.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        const sinDinero = document.body.dataset.gestion === 'puntos';
        const esPaga = !sinDinero && ESTADO.familiaActual?.modoPago === 'paga';
        const esExtra = usaPagaFija() && document.getElementById('extra-nueva-tarea').checked;
        const importeExtra = parseFloat(document.getElementById('importe-extra-tarea').value) || 0;
        if (esExtra && importeExtra <= 0) { mostrarToast('Introduce el importe extra', 'error'); return; }
        const datos = {
          titulo: document.getElementById('titulo-nueva-tarea').value.trim(),
          estancia: document.getElementById('estancia-nueva-tarea').value,
          miembroId: opcionElegida.value,
          miembroNombre: opcionElegida.dataset.nombre,
          dinero: esExtra ? importeExtra : (esPaga || sinDinero ? 0 : (parseFloat(document.getElementById('dinero-nueva-tarea').value) || 0)),
          paga: esPaga && !esExtra,
          ...(esExtra ? { extra: document.getElementById('destino-extra-tarea').value } : {}),
          puntos: parseInt(document.getElementById('puntos-nueva-tarea').value, 10) || 0,
          fecha: document.getElementById('fecha-nueva-tarea').value,
          hora: document.getElementById('hora-nueva-tarea').value,
        };
        const editando = tareaEditada;
        if (editando) {
          const cambios = { ...datos, extra: datos.extra || firebase.firestore.FieldValue.delete() };
          // Con un plazo nuevo que aún no ha pasado, la tarea deja de estar vencida.
          if ((datos.fecha !== editando.fecha || datos.hora !== (editando.hora || '')) && limiteDeTarea(datos) > new Date()) {
            Object.assign(cambios, { vencidaAvisada: false, fueraDePlazo: false, cerrada: false, ocultaHijo: false });
          }
          await refFamilia().collection('tareas').doc(editando.id).update(cambios);
        } else {
          const hijos = marcados.map((m) => ({ value: m.value, dataset: m.dataset }));
          if (repetir) {
            const dinero = document.body.dataset.gestion === 'puntos' ? 0 : (parseFloat(document.getElementById('dinero-nueva-tarea').value) || 0);
            await crearAutomatizaciones({ titulo: datos.titulo, estancia: datos.estancia, dinero, puntos: datos.puntos, hora: datos.hora || '20:00', dias }, hijos);
          } else {
            for (const hijo of hijos) {
              await crearTareaNueva({ ...datos, miembroId: hijo.value, miembroNombre: hijo.dataset.nombre });
            }
          }
        }
        modalNuevaTarea.close();
        evento.target.reset();
        reiniciarOpcionesTarea(false);
        actualizarCampoDineroNuevaTarea();
        mostrarToast(editando ? 'Tarea actualizada' : (repetir ? 'Tarea automática creada' : '¡Tarea creada!'), 'exito');
        actualizarHijosExtra();
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo crear la tarea. Inténtalo de nuevo.', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    // Aprobar/rechazar una tarea desde "Tareas de la familia" y también
    // desde el modal de tareas pendientes de un hijo (mismo comportamiento).
    // "marcar-hecha-padre" es el caso especial de un hijo sin dispositivo:
    // el padre marca la tarea como hecha y de paso queda aprobada, en un
    // único clic (equivale a "hecha" + "aprobada" a la vez, con su saldo).
    async function manejarAccionesTarea(evento) {
      const boton = evento.target.closest('[data-accion="aprobar"], [data-accion="rechazar"], [data-accion="marcar-hecha-padre"]');
      if (!boton) return;
      const accion = boton.dataset.accion;
      const aprobar = accion !== 'rechazar';
      boton.closest('.acciones-tarea').querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        await resolverTarea(boton.dataset.id, aprobar);
        const mensaje = accion === 'marcar-hecha-padre'
          ? '¡Tarea completada! Saldo actualizado'
          : (aprobar ? '¡Tarea aprobada! Saldo actualizado' : 'Tarea rechazada');
        mostrarToast(mensaje, aprobar ? 'exito' : 'info');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo actualizar la tarea', 'error');
      }
    }
    document.getElementById('lista-tareas-padre')?.addEventListener('click', manejarAccionesTarea);

    async function gestionarTarea(evento) {
      const boton = evento.target.closest('[data-decision], [data-borrar]');
      if (!boton) return;
      const { decision, tarea, borrar } = boton.dataset;
      if (borrar && !await confirmarEnApp('Se borrará para siempre.', { titulo: '¿Borrar la tarea?', aceptar: 'Borrar' })) return;
      if (decision === 'quitada' && !await confirmarEnApp('Tu hijo/a ya no la verá.', { titulo: '¿Quitar la tarea?', aceptar: 'Quitar' })) return;
      boton.disabled = true;
      try {
        if (borrar) {
          await refFamilia().collection('tareas').doc(borrar).delete();
          mostrarToast('Tarea borrada', 'info');
        } else {
          const resultado = await decidirTareaVencida(tarea, decision);
          mostrarToast({ permitida: 'Puede hacerla fuera de plazo', quitada: 'Tarea quitada', cerrada: 'La tarea ya estaba resuelta' }[resultado], 'info');
        }
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo actualizar la tarea', 'error');
        boton.disabled = false;
      }
    }
    document.getElementById('lista-tareas-padre')?.addEventListener('click', gestionarTarea);
    document.getElementById('lista-tareas-modal-hijo')?.addEventListener('click', gestionarTarea);
    document.getElementById('lista-tareas-modal-hijo')?.addEventListener('click', manejarAccionesTarea);

    /* ---- Aprobar a un hijo: exige la contraseña del padre/madre ---- */
    const modalConfirmarAprobacion = document.getElementById('modal-confirmar-aprobacion');
    const formConfirmarAprobacion = document.getElementById('form-confirmar-aprobacion');
    const inputPasswordAprobacion = document.getElementById('password-confirmar-aprobacion');
    let hijoPendienteDeAprobar = null; // { id, botones }

    function cerrarModalConfirmarAprobacion() {
      hijoPendienteDeAprobar = null;
      formConfirmarAprobacion?.reset();
      inputPasswordAprobacion?.closest('.campo-form')?.classList.remove('con-error');
      modalConfirmarAprobacion?.close();
    }

    document.getElementById('btn-cancelar-confirmar-aprobacion')?.addEventListener('click', cerrarModalConfirmarAprobacion);
    modalConfirmarAprobacion?.addEventListener('cancel', () => { hijoPendienteDeAprobar = null; });
    inputPasswordAprobacion?.addEventListener('input', () => {
      inputPasswordAprobacion.closest('.campo-form')?.classList.remove('con-error');
    });

    formConfirmarAprobacion?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!hijoPendienteDeAprobar) return;
      const campo = inputPasswordAprobacion.closest('.campo-form');
      const mensajeError = document.getElementById('error-confirmar-aprobacion');
      const password = inputPasswordAprobacion.value;
      if (!password) {
        mensajeError.textContent = 'Introduce tu contraseña.';
        campo.classList.add('con-error');
        return;
      }
      const botonEnviar = formConfirmarAprobacion.querySelector('button[type="submit"]');
      botonEnviar.disabled = true;
      try {
        const miembroDoc = await db.collection('familias').doc(ESTADO.familiaActual.id)
          .collection('miembros').doc(ESTADO.miembroActual.id).get();
        const hash = await hashTexto(password);
        if (!miembroDoc.exists || hash !== miembroDoc.data().secretoHash) {
          mensajeError.textContent = 'Contraseña incorrecta.';
          campo.classList.add('con-error');
          inputPasswordAprobacion.select();
          return;
        }
        const { id, botones, darAcceso } = hijoPendienteDeAprobar;
        botones.forEach((b) => { b.disabled = true; });
        try {
          if (darAcceso) await refFamilia().collection('miembros').doc(id).update({ 'acceso.estado': 'concedido' });
          else await aprobarHijo(id);
          mostrarToast(darAcceso ? 'Acceso concedido' : 'Miembro aprobado/a con éxito', 'exito');
        } catch (error) {
          console.error(error);
          mostrarToast('No se pudo completar la acción', 'error');
          botones.forEach((b) => { b.disabled = false; });
        }
        cerrarModalConfirmarAprobacion();
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo verificar la contraseña. Inténtalo de nuevo.', 'error');
      } finally {
        botonEnviar.disabled = false;
      }
    });

    document.getElementById('lista-aprobaciones')?.addEventListener('click', async (evento) => {
      const boton = evento.target.closest('[data-accion="aprobar-hijo"], [data-accion="rechazar-hijo"], [data-accion="dar-acceso"], [data-accion="denegar-acceso"]');
      if (!boton) return;
      const botones = boton.closest('.acciones-tarea').querySelectorAll('button');

      if (boton.dataset.accion === 'aprobar-hijo' || boton.dataset.accion === 'dar-acceso') {
        const darAcceso = boton.dataset.accion === 'dar-acceso';
        hijoPendienteDeAprobar = { id: boton.dataset.id, botones, darAcceso };
        formConfirmarAprobacion?.reset();
        document.getElementById('texto-confirmar-aprobacion').textContent = darAcceso
          ? 'Introduce tu contraseña para dar acceso a su dispositivo.'
          : 'Introduce tu contraseña para aprobar esta solicitud.';
        formConfirmarAprobacion.querySelector('button[type="submit"]').textContent = darAcceso ? 'Dar acceso' : 'Aprobar';
        modalConfirmarAprobacion?.showModal();
        inputPasswordAprobacion?.focus();
        return;
      }

      botones.forEach((b) => { b.disabled = true; });
      try {
        // Denegar el acceso solo borra la solicitud: el perfil del hijo se conserva.
        if (boton.dataset.accion === 'denegar-acceso') {
          await refFamilia().collection('miembros').doc(boton.dataset.id)
            .update({ acceso: firebase.firestore.FieldValue.delete() });
        } else await rechazarHijo(boton.dataset.id);
        mostrarToast('Solicitud rechazada', 'info');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo completar la acción', 'error');
      }
    });

    document.getElementById('lista-familia-aprobaciones')?.addEventListener('click', async (evento) => {
      const boton = evento.target.closest('[data-accion="eliminar-miembro"]');
      if (!boton) return;
      const id = boton.dataset.id;
      const nombre = boton.dataset.nombre;

      if (!await confirmarEnApp('Esta acción no se puede deshacer.', { titulo: `¿Quitar a ${nombre} de la familia?`, aceptar: 'Quitar' })) return;

      boton.disabled = true;
      try {
        await eliminarMiembroDeFamilia(id);
        mostrarToast(`${nombre} ha sido eliminado/a de la familia`, 'info');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo eliminar a esta persona. Inténtalo de nuevo.', 'error');
        boton.disabled = false;
      }
    });

    /* ---- Añadir hijo sin dispositivo móvil (lo gestiona el padre) ---- */
    const modalAnadirHijo = document.getElementById('modal-anadir-hijo-sin-dispositivo');
    const formAnadirHijo = document.getElementById('form-anadir-hijo-sin-dispositivo');

    document.getElementById('btn-abrir-anadir-hijo')?.addEventListener('click', () => {
      formAnadirHijo?.reset();
      formAnadirHijo?.querySelectorAll('.campo-form.con-error').forEach((c) => c.classList.remove('con-error'));
      document.querySelectorAll('#selector-avatar-hijo-manual .opcion-avatar-animal').forEach((b, indice) => {
        b.classList.toggle('seleccionado', indice === 0);
      });
      modalAnadirHijo?.showModal();
    });
    document.getElementById('btn-cerrar-anadir-hijo')?.addEventListener('click', () => modalAnadirHijo?.close());
    modalAnadirHijo?.addEventListener('click', (evento) => {
      const rect = modalAnadirHijo.getBoundingClientRect();
      const dentro = evento.clientX >= rect.left && evento.clientX <= rect.right
        && evento.clientY >= rect.top && evento.clientY <= rect.bottom;
      if (!dentro) modalAnadirHijo.close();
    });

    formAnadirHijo?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!validarFormulario(formAnadirHijo)) return;

      const nombre = document.getElementById('nombre-hijo-sin-dispositivo').value.trim();
      const avatarEmoji = obtenerEmojiSeleccionado('selector-avatar-hijo-manual');
      const boton = evento.target.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        await registrarHijoSinDispositivo(nombre, avatarEmoji);
        modalAnadirHijo.close();
        mostrarToast(`¡${nombre} se ha añadido a tu familia!`, 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo añadir al hijo/a. Inténtalo de nuevo.', 'error');
      } finally {
        boton.disabled = false;
      }
    });

    /* ---- Ver todas las tareas pendientes de un hijo, desde su tarjeta ---- */
    const modalTareasHijo = document.getElementById('modal-tareas-hijo');

    document.getElementById('lista-hijos-inicio')?.addEventListener('click', (evento) => {
      // Si el clic viene de los botones +/- de saldo, esos ya tienen su
      // propio manejador (inicializarModalAjusteSaldo): no abrimos aquí.
      if (evento.target.closest('[data-accion="ajustar-saldo"]')) return;
      const tarjeta = evento.target.closest('.tarjeta-hijo');
      if (!tarjeta) return;
      abrirModalTareasHijo(tarjeta.dataset.id, tarjeta.dataset.nombre);
    });
    // Accesible también con teclado (la tarjeta tiene role="button" y tabindex="0").
    document.getElementById('lista-hijos-inicio')?.addEventListener('keydown', (evento) => {
      if (evento.key !== 'Enter' && evento.key !== ' ') return;
      if (evento.target.closest('button')) return;
      const tarjeta = evento.target.closest('.tarjeta-hijo');
      if (!tarjeta) return;
      evento.preventDefault();
      abrirModalTareasHijo(tarjeta.dataset.id, tarjeta.dataset.nombre);
    });

    document.getElementById('lista-pagas-hijos')?.addEventListener('click', async (evento) => {
      const boton = evento.target.closest('.btn-pagar-ajustes');
      if (!boton) return;
      const hijo = ESTADO.hijosFamiliaCache.find((h) => h.id === boton.dataset.id);
      if (!hijo) return;
      const total = pagaDeHijo(hijo).importe + (Number(hijo.pagaExtras) || 0);
      if (total <= 0) { mostrarToast('Primero pon su paga en Ajustes, Modo de pago', 'error'); return; }
      const aviso = hijo.ultimaPaga ? ` El último pago fue: ${formatearFecha(hijo.ultimaPaga)}.` : '';
      if (!await confirmarEnApp(`Se sumarán ${formatearDinero(total)} a su saldo.${aviso}`, { titulo: `¿Pagar la paga a ${hijo.nombre}?`, aceptar: 'Pagar' })) return;
      boton.disabled = true;
      try {
        await pagarPaga(hijo.id);
        mostrarToast('Paga abonada', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo pagar la paga', 'error');
        boton.disabled = false;
      }
    });

    function abrirModalTareasHijo(miembroId, nombre) {
      ESTADO.hijoModalTareasId = miembroId;
      document.getElementById('titulo-modal-tareas-hijo').textContent = `Resumen de ${nombre}`;
      renderizarTareasModalHijo(miembroId);
      escucharObjetivosFicha(miembroId);
      modalTareasHijo?.showModal();
    }

    function cerrarModalTareasHijo() {
      ESTADO.hijoModalTareasId = null;
      modalTareasHijo?.close();
    }

    document.getElementById('btn-cerrar-tareas-hijo')?.addEventListener('click', cerrarModalTareasHijo);
    modalTareasHijo?.addEventListener('close', () => {
      ESTADO.hijoModalTareasId = null;
      dejarDeEscucharFicha?.();
      dejarDeEscucharFicha = null;
    });
    modalTareasHijo?.addEventListener('click', (evento) => {
      const rect = modalTareasHijo.getBoundingClientRect();
      const dentro = evento.clientX >= rect.left && evento.clientX <= rect.right
        && evento.clientY >= rect.top && evento.clientY <= rect.bottom;
      if (!dentro && evento.target === modalTareasHijo) modalTareasHijo.close();
    });
  }

      /* ================================================================
     15.1 AJUSTE MANUAL DE SALDO (padre, +/- en la tarjeta del hijo)
     ================================================================ */
  let modalAjusteSaldoInicializado = false; // evita añadir los listeners dos veces

  function inicializarModalAjusteSaldo() {
    if (modalAjusteSaldoInicializado) return; // ← blindaje: si se llama dos veces, no vuelve a engancharse
    modalAjusteSaldoInicializado = true;

    const modal = document.getElementById('modal-ajustar-saldo');
    const selectorTipo = document.getElementById('tipo-ajustar-saldo');
    const campoImporte = document.getElementById('importe-ajustar-saldo');
    const form = document.getElementById('form-ajustar-saldo');
    if (!modal || !form) return;

    let miembroObjetivoId = null;
    let signoActual = 1;
    let procesando = false; // evita doble envío si el submit se disparase dos veces

    document.getElementById('lista-hijos-inicio')?.addEventListener('click', (evento) => {
      const boton = evento.target.closest('[data-accion="ajustar-saldo"]');
      if (!boton) return;
      miembroObjetivoId = boton.dataset.id;
      signoActual = boton.classList.contains('restar') ? -1 : 1;
      selectorTipo.querySelectorAll('.chip-tipo').forEach((c, i) => c.classList.toggle('activo', i === indiceTipoInicial()));
      campoImporte.value = '';
      modal.showModal();
    });

    document.getElementById('btn-cerrar-ajustar-saldo')?.addEventListener('click', () => modal.close());
    modal.addEventListener('click', (evento) => {
      const rect = modal.getBoundingClientRect();
      const dentro = evento.clientX >= rect.left && evento.clientX <= rect.right
        && evento.clientY >= rect.top && evento.clientY <= rect.bottom;
      if (!dentro) modal.close();
    });

    selectorTipo?.addEventListener('click', (evento) => {
      const chip = evento.target.closest('.chip-tipo');
      if (!chip) return;
      selectorTipo.querySelectorAll('.chip-tipo').forEach((c) => c.classList.remove('activo'));
      chip.classList.add('activo');
    });

    // Usamos onsubmit (asignación directa) en vez de addEventListener:
    // así, aunque algo vuelva a llamar a esta función, se SOBRESCRIBE
    // el handler anterior en lugar de acumularse un segundo.
    form.onsubmit = async (evento) => {
      evento.preventDefault();
      if (procesando || !miembroObjetivoId) return; // ← blindaje extra contra doble disparo
      procesando = true;

      const tipo = document.body.dataset.gestion === 'puntos' ? 'puntos' : (selectorTipo.querySelector('.chip-tipo.activo')?.dataset.tipo || 'dinero');
      const importe = parseFloat(campoImporte.value);

      if (!importe || importe <= 0) {
        mostrarToast('Introduce un importe válido', 'error');
        procesando = false;
        return;
      }

      const boton = form.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        await ajustarSaldoHijo(miembroObjetivoId, tipo, signoActual, importe);
        modal.close();
        mostrarToast('¡Saldo actualizado!', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo actualizar el saldo. Inténtalo de nuevo.', 'error');
      } finally {
        boton.disabled = false;
        procesando = false;
      }
    };
  }

    /* ================================================================
     16. ACCIONES DEL HIJO SOBRE SUS TAREAS Y OBJETIVOS
     ================================================================ */
  function inicializarPanelHijo() {
    document.querySelector('#pantalla-tareas-hijo .tareas')?.addEventListener('click', async (evento) => {
      const boton = evento.target.closest('[data-accion="marcar-hecha"], [data-accion="reintentar"]');
      if (!boton) return;
      boton.disabled = true;
      try {
        if (boton.dataset.accion === 'marcar-hecha') {
          await marcarTareaComoHecha(boton.dataset.id);
          mostrarToast('¡Enviado a revisión!', 'exito');
        } else {
          await reintentarTarea(boton.dataset.id);
          mostrarToast('Vuelve a intentarlo, ¡tú puedes!', 'info');
        }
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo actualizar la tarea', 'error');
      }
    });

    document.getElementById('btn-exportar-completadas-hijo')?.addEventListener('click', () => {
      exportarTareasCompletadas(ESTADO.miembroActual?.id);
    });

    document.querySelector('#pantalla-objetivos-hijo .objetives')?.addEventListener('click', async (evento) => {
      const botonEliminar = evento.target.closest('[data-accion="eliminar-objetivo"]');
      if (!botonEliminar) return;
      const nombre = botonEliminar.dataset.nombre;
      const importeActual = parseFloat(botonEliminar.dataset.actual) || 0;
      const mensaje = importeActual > 0
        ? `¿Eliminar "${nombre}"? Los ${formatearDinero(importeActual)} ahorrados volverán a tu saldo.`
        : `¿Eliminar "${nombre}"?`;
      if (!await confirmarEnApp(mensaje, { titulo: 'Eliminar objetivo' })) return;

      botonEliminar.disabled = true;
      try {
        await borrarObjetivo(botonEliminar.dataset.id, importeActual);
        mostrarToast('Objetivo eliminado', 'info');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo eliminar el objetivo', 'error');
        botonEliminar.disabled = false;
      }
    });

    const modal = document.getElementById('modal-nuevo-objetivo');
    const form = document.getElementById('form-nuevo-objetivo');

    document.getElementById('btn-abrir-nuevo-objetivo')?.addEventListener('click', () => {
      form?.reset();
      modal?.showModal();
    });
    document.getElementById('btn-cerrar-nuevo-objetivo')?.addEventListener('click', () => modal?.close());
    modal?.addEventListener('click', (evento) => {
      const rect = modal.getBoundingClientRect();
      const dentro = evento.clientX >= rect.left && evento.clientX <= rect.right
        && evento.clientY >= rect.top && evento.clientY <= rect.bottom;
      if (!dentro) modal.close();
    });

    form?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const nombre = document.getElementById('nombre-nuevo-objetivo').value.trim();
      const total = parseFloat(document.getElementById('precio-nuevo-objetivo').value);
      if (!total || total <= 0) {
        mostrarToast('Introduce un precio válido', 'error');
        return;
      }
      const boton = form.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        await crearObjetivoNuevo(nombre, total);
        modal.close();
        mostrarToast('¡Objetivo añadido!', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo añadir el objetivo', 'error');
      } finally {
        boton.disabled = false;
      }
    });
  }
  // ← ESTA llave de cierre es la que probablemente falta en tu archivo.
  //   Todo lo de abajo (16.1) debe estar FUERA de inicializarPanelHijo,
  //   al mismo nivel, no dentro.

  /* ================================================================
     16.1 AÑADIR DINERO A UN OBJETIVO (hijo, desde su saldo)
     ================================================================ */
  function inicializarModalAportarObjetivo() {
    const modal = document.getElementById('modal-aportar-objetivo');
    const subtitulo = document.getElementById('subtitulo-aportar-objetivo');
    const campoImporte = document.getElementById('importe-aportar-objetivo');
    const mensajeError = document.getElementById('error-aportar-objetivo');
    const form = document.getElementById('form-aportar-objetivo');
    if (!modal || !form) return;

    let objetivoActualId = null;
    let objetivoActualNombre = '';

    document.querySelector('#pantalla-objetivos-hijo .objetives')?.addEventListener('click', (evento) => {
      const boton = evento.target.closest('[data-accion="aportar-objetivo"]');
      if (!boton) return;
      objetivoActualId = boton.dataset.id;
      objetivoActualNombre = boton.dataset.nombre;
      subtitulo.textContent = `¿Cuánto quieres añadir a "${objetivoActualNombre}" desde tu saldo?`;
      campoImporte.value = '';
      mensajeError.style.display = 'none';
      modal.showModal();
    });

    document.getElementById('btn-cerrar-aportar-objetivo')?.addEventListener('click', () => modal.close());
    modal.addEventListener('click', (evento) => {
      const rect = modal.getBoundingClientRect();
      const dentro = evento.clientX >= rect.left && evento.clientX <= rect.right
        && evento.clientY >= rect.top && evento.clientY <= rect.bottom;
      if (!dentro) modal.close();
    });

    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!objetivoActualId) return;
      const importe = parseFloat(campoImporte.value);
      if (!importe || importe <= 0) {
        mostrarToast('Introduce un importe válido', 'error');
        return;
      }

      mensajeError.style.display = 'none';
      const boton = form.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        await aportarAObjetivo(objetivoActualId, objetivoActualNombre, importe);
        modal.close();
        mostrarToast('¡Dinero añadido al objetivo!', 'exito');
      } catch (error) {
        if (error.codigo === 'SALDO_INSUFICIENTE') {
          mensajeError.style.display = 'block';
        } else {
          console.error(error);
          mostrarToast('No se pudo añadir el dinero. Inténtalo de nuevo.', 'error');
        }
      } finally {
        boton.disabled = false;
      }
    });
  }

  /* ================================================================
     17. TRANSFERENCIAS ENTRE MIEMBROS DE LA FAMILIA
     ================================================================ */
  async function poblarSelectDestinatarios() {
    const select = document.getElementById('destinatario-transferencia');
    if (!select || !ESTADO.familiaActual || !ESTADO.miembroActual) return;

    const snapshot = await refFamilia().collection('miembros').get();
    const otros = snapshot.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((m) => m.id !== ESTADO.miembroActual.id && m.aprobado);

    select.innerHTML = otros.map((m) =>
      `<option value="${m.id}">${m.nombre} (${m.rol === 'padre' ? 'Padre/Madre' : 'Hijo/a'})</option>`
    ).join('');
  }

  async function realizarTransferencia(destinatarioId, tipo, importe) {
    const campoSaldo = tipo === 'dinero' ? 'saldoDinero' : 'saldoPuntos';
    const remitenteRef = refFamilia().collection('miembros').doc(ESTADO.miembroActual.id);
    const destinatarioRef = refFamilia().collection('miembros').doc(destinatarioId);

    const remitenteDoc = await remitenteRef.get();
    const saldoActual = (remitenteDoc.data() || {})[campoSaldo] || 0;
    if (importe > saldoActual) {
      const error = new Error('Saldo insuficiente');
      error.codigo = 'SALDO_INSUFICIENTE';
      throw error;
    }

    const destinatarioDoc = await destinatarioRef.get();
    const nombreDestinatario = (destinatarioDoc.data() || {}).nombre || 'un familiar';
    const rolDestinatario = (destinatarioDoc.data() || {}).rol || '';
    const rolRemitente = ESTADO.miembroActual.rol;
    const etiquetaTipo = tipo === 'dinero' ? '' : ' (puntos)';
    const esPagoHijoPadre = rolRemitente === 'hijo' && rolDestinatario === 'padre';

    const lote = db.batch();
    lote.update(remitenteRef, { [campoSaldo]: firebase.firestore.FieldValue.increment(-importe) });
    lote.update(destinatarioRef, { [campoSaldo]: firebase.firestore.FieldValue.increment(importe) });

    const movRemitente = refFamilia().collection('movimientos').doc();
    lote.set(movRemitente, {
      miembroId: ESTADO.miembroActual.id,
      texto: `Transferencia a ${nombreDestinatario}${etiquetaTipo}`,
      importe: tipo === 'dinero' ? -importe : 0,
      puntos: tipo === 'puntos' ? -importe : 0,
      remitenteRol: rolRemitente,
      destinatarioRol: rolDestinatario,
      esPagoHijoPadre,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });

    const movDestinatario = refFamilia().collection('movimientos').doc();
    lote.set(movDestinatario, {
      miembroId: destinatarioId,
      miembroNombreOrigen: ESTADO.miembroActual.nombre,
      texto: `Transferencia de ${ESTADO.miembroActual.nombre}${etiquetaTipo}`,
      importe: tipo === 'dinero' ? importe : 0,
      puntos: tipo === 'puntos' ? importe : 0,
      remitenteRol: rolRemitente,
      destinatarioRol: rolDestinatario,
      esPagoHijoPadre,
      creadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    });

    await lote.commit();
  }

  function inicializarModalTransferencia() {
    const modal = document.getElementById('modal-transferencia');
    const selectorTipo = document.getElementById('tipo-transferencia');
    const campoImporte = document.getElementById('importe-transferencia');
    const mensajeError = document.getElementById('error-transferencia');
    const form = document.getElementById('form-transferencia');
    if (!modal || !form) return;

    let procesando = false; // ← blindaje contra doble envío (doble clic / doble submit)

    document.getElementById('btn-abrir-transferencia')?.addEventListener('click', async () => {
      await poblarSelectDestinatarios();
      selectorTipo.querySelectorAll('.chip-tipo').forEach((chip, indice) => chip.classList.toggle('activo', indice === indiceTipoInicial()));
      campoImporte.value = '';
      mensajeError.style.display = 'none';
      modal.showModal();
    });

    document.getElementById('btn-cerrar-transferencia')?.addEventListener('click', () => modal.close());
    modal.addEventListener('click', (evento) => {
      const rect = modal.getBoundingClientRect();
      const dentro = evento.clientX >= rect.left && evento.clientX <= rect.right
        && evento.clientY >= rect.top && evento.clientY <= rect.bottom;
      if (!dentro) modal.close();
    });

    selectorTipo?.addEventListener('click', (evento) => {
      const chip = evento.target.closest('.chip-tipo');
      if (!chip) return;
      selectorTipo.querySelectorAll('.chip-tipo').forEach((c) => c.classList.remove('activo'));
      chip.classList.add('activo');
    });

    // onsubmit (asignación directa) en vez de addEventListener: si esta
    // función se llamase dos veces por accidente, se SOBRESCRIBE el
    // handler en lugar de acumularse un segundo listener.
    form.onsubmit = async (evento) => {
      evento.preventDefault();
      if (procesando) return; // ← evita crear dos transferencias iguales
      procesando = true;

      const destinatarioId = document.getElementById('destinatario-transferencia').value;
      const tipo = document.body.dataset.gestion === 'puntos' ? 'puntos' : (selectorTipo.querySelector('.chip-tipo.activo')?.dataset.tipo || 'dinero');
      const importe = parseFloat(campoImporte.value);

      if (!destinatarioId) {
        mostrarToast('Elige a quién quieres enviarlo', 'error');
        procesando = false;
        return;
      }
      if (!importe || importe <= 0) {
        mostrarToast('Introduce un importe válido', 'error');
        procesando = false;
        return;
      }

      mensajeError.style.display = 'none';
      const boton = form.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        await realizarTransferencia(destinatarioId, tipo, importe);
        modal.close();
        mostrarToast('¡Transferencia realizada!', 'exito');
      } catch (error) {
        if (error.codigo === 'SALDO_INSUFICIENTE') {
          mensajeError.style.display = 'block';
        } else {
          console.error(error);
          mostrarToast('No se pudo completar la transferencia. Inténtalo de nuevo.', 'error');
        }
      } finally {
        boton.disabled = false;
        procesando = false;
      }
    };
  }

  /* ================================================================
     18. MOSTRAR / OCULTAR CONTRASEÑAS
     ================================================================ */
  function inicializarMostrarContrasenas() {
    document.querySelectorAll('.btn-mostrar-pass').forEach((boton) => {
      boton.addEventListener('click', () => {
        const campo = document.getElementById(boton.dataset.objetivo);
        if (!campo) return;
        const mostrando = campo.type === 'text';
        campo.type = mostrando ? 'password' : 'text';
        boton.textContent = mostrando ? '👁️' : '🙈';
        boton.classList.toggle('activo', !mostrando);
      });
    });

    const botonPinBoxes = document.querySelector('.btn-mostrar-pin-boxes');
    botonPinBoxes?.addEventListener('click', () => {
      const casillas = document.querySelectorAll('#modo-pin .pin-box');
      const mostrando = casillas[0]?.type === 'text';
      casillas.forEach((c) => { c.type = mostrando ? 'password' : 'text'; });
      botonPinBoxes.textContent = mostrando ? '👁️ Mostrar PIN' : '🙈 Ocultar PIN';
    });
  }


  /* ================================================================
     20. RECUPERACIÓN DE ACCESO (contraseña, código NEAT, PIN)
     ================================================================ */
  // Vincula la cuenta de Firebase Auth (email) con el miembro de la familia.
  // Es lo que permite, más tarde, recuperar contraseña o código con el email.
  async function guardarCuentaAdulto(familiaId, miembroId, nombre) {
    const usuario = firebase.auth().currentUser;
    const email = ESTADO.registroTemporalAdulto?.email;
    if (!usuario || !email) return;
    try {
      await db.collection('cuentas').doc(usuario.uid).set({
        email: email.trim().toLowerCase(), familiaId, miembroId, nombre,
        creadaEn: firebase.firestore.FieldValue.serverTimestamp(),
      });
    } catch (error) {
      console.warn('[Family Neat] No se pudo guardar el vínculo de cuenta:', error.message);
    }
  }

  // Inicia sesión en Firebase con el correo de este miembro. Tras cambiar de
  // correo, la ficha de "cuentas" no sabe si ya se ha confirmado el enlace, así
  // que se prueba el nuevo, el actual y el anterior, y se deja el que funcione.
  async function iniciarSesionCuenta(miembroId, password) {
    const q = await db.collection('cuentas').where('miembroId', '==', miembroId).limit(1).get();
    if (q.empty) throw Object.assign(new Error('sin cuenta'), { code: 'app/cuenta-no-encontrada' });
    const { email, emailPendiente, emailAnterior } = q.docs[0].data();
    let fallo;
    for (const correo of [emailPendiente, email, emailAnterior].filter(Boolean)) {
      try {
        const cred = await firebase.auth().signInWithEmailAndPassword(correo, password);
        if (correo !== email) {
          await q.docs[0].ref.update({
            email: correo,
            emailAnterior: email,
            emailPendiente: firebase.firestore.FieldValue.delete(),
          });
        }
        return cred;
      } catch (error) {
        if (!['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(error.code)) throw error;
        fallo = error;
      }
    }
    throw fallo;
  }

  // Mantiene la contraseña de Firebase Auth igual que la de la app al cambiarla en Ajustes.
  async function sincronizarPasswordFirebase(actual, nueva) {
    try {
      const auth = firebase.auth();
      let usuario = auth.currentUser;
      if (!usuario || usuario.isAnonymous) {
        await iniciarSesionCuenta(ESTADO.miembroActual.id, actual);
        usuario = auth.currentUser;
      } else {
        await usuario.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(usuario.email, actual));
      }
      await usuario.updatePassword(nueva);
    } catch (error) {
      console.warn('[Family Neat] No se pudo sincronizar la contraseña con Firebase Auth:', error.code || error.message);
    }
  }

  function mensajeErrorRecuperacion(error) {
    switch (error?.code) {
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found': return 'Email o contraseña incorrectos';
      case 'auth/invalid-email': return 'El email no es válido';
      case 'auth/too-many-requests': return 'Demasiados intentos. Espera unos minutos';
      case 'auth/network-request-failed': return 'Sin conexión. Revisa tu internet';
      case 'app/cuenta-no-encontrada': return 'No hay ninguna familia vinculada a esta cuenta';
      default: return 'No se pudo completar la operación. Inténtalo de nuevo';
    }
  }

  function inicializarRecuperacion() {
    const mPass = document.getElementById('modal-recuperar-password');
    const mCodigo = document.getElementById('modal-recuperar-codigo');
    const mPin = document.getElementById('modal-recuperar-pin');
    const modalLogin = document.getElementById('modal-login');
    const mostrar = (el, visible) => { if (el) el.hidden = !visible; };
    let emailReset = '';
    let timerReenvioReset = null;

    function abrirRecuperarPassword() {
      document.querySelectorAll('dialog[open]').forEach((d) => { if (d !== mPass) d.close(); });
      mostrar(document.getElementById('vista-reset-email'), true);
      mostrar(document.getElementById('vista-reset-enviado'), false);
      document.getElementById('form-reset-email')?.reset();
      document.getElementById('form-reset-sync')?.reset();
      mPass?.showModal();
    }

    // --- Contraseña olvidada ---
    document.body.addEventListener('click', (evento) => {
      if (evento.target.closest('[data-abrir-recuperar-password]')) abrirRecuperarPassword();
    });

    function bloquearReenvioReset(segundos = 60) {
      const boton = document.getElementById('btn-reset-reenviar');
      if (!boton) return;
      clearInterval(timerReenvioReset);
      let restante = segundos;
      boton.disabled = true;
      boton.textContent = `Reenviar enlace (${restante}s)`;
      timerReenvioReset = setInterval(() => {
        restante -= 1;
        if (restante <= 0) {
          clearInterval(timerReenvioReset);
          boton.disabled = false;
          boton.textContent = 'Reenviar enlace';
        } else {
          boton.textContent = `Reenviar enlace (${restante}s)`;
        }
      }, 1000);
    }

    async function enviarEnlaceReset(email) {
      try {
        await firebase.auth().sendPasswordResetEmail(email, opcionesEnlaceCorreo());
      } catch (error) {
        // No revelamos si el email existe o no.
        if (error.code !== 'auth/user-not-found') throw error;
      }
    }

    const formResetEmail = document.getElementById('form-reset-email');
    formResetEmail?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!validarFormulario(formResetEmail)) return;
      const boton = document.getElementById('btn-enviar-reset');
      emailReset = document.getElementById('reset-email').value.trim().toLowerCase();
      boton.disabled = true;
      try {
        await enviarEnlaceReset(emailReset);
        document.getElementById('reset-email-destino').textContent = emailReset;
        mostrar(document.getElementById('vista-reset-email'), false);
        mostrar(document.getElementById('vista-reset-enviado'), true);
        bloquearReenvioReset();
      } catch (error) {
        console.error(error);
        mostrarToast(mensajeErrorRecuperacion(error), 'error');
      } finally {
        boton.disabled = false;
      }
    });

    document.getElementById('btn-reset-reenviar')?.addEventListener('click', async () => {
      try {
        await enviarEnlaceReset(emailReset);
        mostrarToast('Enlace reenviado', 'exito');
        bloquearReenvioReset();
      } catch (error) {
        mostrarToast(mensajeErrorRecuperacion(error), 'error');
      }
    });

    // Tras crear la contraseña nueva en el enlace de Firebase, la activamos en la app:
    // iniciar sesión con ella demuestra que el email es del usuario.
    const formResetSync = document.getElementById('form-reset-sync');
    formResetSync?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!validarFormulario(formResetSync)) return;
      const nueva = document.getElementById('reset-password-nueva').value;
      const boton = document.getElementById('btn-activar-password');
      boton.disabled = true;
      try {
        const cred = await firebase.auth().signInWithEmailAndPassword(emailReset, nueva);
        const cuenta = await db.collection('cuentas').doc(cred.user.uid).get();
        if (!cuenta.exists) throw Object.assign(new Error('sin cuenta'), { code: 'app/cuenta-no-encontrada' });
        const { familiaId, miembroId } = cuenta.data();
        await db.collection('familias').doc(familiaId).collection('miembros').doc(miembroId)
          .update({ secretoHash: await hashTexto(nueva) });
        mPass?.close();
        mostrarToast('Contraseña actualizada. Ya puedes iniciar sesión', 'exito');
      } catch (error) {
        console.error(error);
        const msg = error.code === 'auth/invalid-credential' || error.code === 'auth/wrong-password'
          ? 'Todavía no es la contraseña nueva. Crea primero la nueva desde el enlace del correo'
          : mensajeErrorRecuperacion(error);
        mostrarToast(msg, 'error');
      } finally {
        boton.disabled = false;
      }
    });

    // --- Enlaces del login ---
    document.getElementById('btn-olvide-secreto')?.addEventListener('click', () => {
      const esHijo = ESTADO.perfilSeleccionado?.rol === 'hijo';
      modalLogin?.close();
      if (esHijo) mPin?.showModal(); else abrirRecuperarPassword();
    });

    // --- Código NEAT olvidado ---
    function resetearModalCodigo() {
      document.getElementById('form-recuperar-codigo')?.reset();
      mostrar(document.getElementById('vista-codigo-form'), true);
      mostrar(document.getElementById('vista-codigo-resultado'), false);
    }
    document.getElementById('btn-olvide-codigo')?.addEventListener('click', () => {
      resetearModalCodigo();
      document.querySelectorAll('#selector-rol-codigo .chip-tipo').forEach((c) => c.classList.toggle('activo', c.dataset.rol === 'padre'));
      mostrar(document.getElementById('panel-codigo-padre'), true);
      mostrar(document.getElementById('panel-codigo-hijo'), false);
      mCodigo?.showModal();
    });
    document.getElementById('selector-rol-codigo')?.addEventListener('click', (evento) => {
      const chip = evento.target.closest('.chip-tipo');
      if (!chip) return;
      document.querySelectorAll('#selector-rol-codigo .chip-tipo').forEach((c) => c.classList.toggle('activo', c === chip));
      mostrar(document.getElementById('panel-codigo-padre'), chip.dataset.rol === 'padre');
      mostrar(document.getElementById('panel-codigo-hijo'), chip.dataset.rol === 'hijo');
    });

    let codigoRecuperado = '';
    const formCodigo = document.getElementById('form-recuperar-codigo');
    formCodigo?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!validarFormulario(formCodigo)) return;
      const email = document.getElementById('codigo-rec-email').value.trim().toLowerCase();
      const password = document.getElementById('codigo-rec-password').value;
      const boton = document.getElementById('btn-ver-codigo');
      boton.disabled = true;
      try {
        const cred = await firebase.auth().signInWithEmailAndPassword(email, password);
        const cuenta = await db.collection('cuentas').doc(cred.user.uid).get();
        if (!cuenta.exists) throw Object.assign(new Error('sin cuenta'), { code: 'app/cuenta-no-encontrada' });
        const familia = await db.collection('familias').doc(cuenta.data().familiaId).get();
        if (!familia.exists) throw Object.assign(new Error('sin familia'), { code: 'app/cuenta-no-encontrada' });
        codigoRecuperado = familia.data().codigo;
        document.getElementById('codigo-recuperado').textContent = `NEAT-${codigoRecuperado}`;
        mostrar(document.getElementById('vista-codigo-form'), false);
        mostrar(document.getElementById('vista-codigo-resultado'), true);
      } catch (error) {
        console.error(error);
        mostrarToast(mensajeErrorRecuperacion(error), 'error');
      } finally {
        boton.disabled = false;
      }
    });
    document.getElementById('btn-copiar-codigo-recuperado')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(codigoRecuperado)
        .then(() => mostrarToast('¡Código copiado!', 'exito'))
        .catch(() => mostrarToast(`NEAT-${codigoRecuperado}`, 'info'));
    });
    document.getElementById('btn-usar-codigo-recuperado')?.addEventListener('click', () => {
      const campo = document.getElementById('code-family-search');
      if (campo) campo.value = codigoRecuperado;
      mCodigo?.close();
      document.getElementById('btn-buscar')?.click();
    });
  }

  /* ================================================================
     21. AJUSTES: diálogos, resumen y restablecer PIN
     ================================================================ */
  // Foto de la familia en el banner "Tu familia" y en Ajustes; sin foto, la casa.
  function pintarFotoFamilia() {
    const foto = ESTADO.familiaActual?.foto || '';
    document.querySelectorAll('.foto-familia-ui').forEach((el) => {
      el.textContent = foto ? '' : '🏠';
      el.style.backgroundImage = foto ? `url("${foto}")` : '';
      el.classList.toggle('con-foto', !!foto);
    });
    const quitar = document.getElementById('btn-quitar-foto-familia');
    if (quitar) quitar.hidden = !foto;
    const ajustar = document.getElementById('btn-ajustar-foto-familia');
    if (ajustar) ajustar.hidden = !foto;
    const vista = document.getElementById('vista-foto-familia');
    if (vista) {
      vista.hidden = !foto;
      vista.style.backgroundImage = foto ? `url("${foto}")` : '';
    }
  }

  function inicializarFotoFamilia() {
    const input = document.getElementById('input-foto-familia');
    const guardar = async (foto) => {
      try {
        await refFamilia().update({ foto });
        ESTADO.familiaActual.foto = foto;
        pintarFotoFamilia();
        document.getElementById('modal-foto-familia')?.close();
        mostrarToast(foto ? 'Foto de la familia guardada' : 'Foto quitada', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo guardar la foto', 'error');
      }
    };
    [input, document.getElementById('input-foto-familia-camara')].forEach((entrada) => {
      entrada?.addEventListener('change', () => {
        const archivo = entrada.files[0];
        entrada.value = '';
        if (archivo) abrirRecortadorFoto(archivo, guardar);
      });
    });
    document.getElementById('btn-ajustar-foto-familia')?.addEventListener('click', () => {
      const foto = ESTADO.familiaActual?.foto;
      if (foto) abrirRecortadorFoto(foto, guardar);
    });
    document.getElementById('btn-quitar-foto-familia')?.addEventListener('click', () => guardar(''));
  }

  function actualizarNombreFamiliaUI() {
    pintarFotoFamilia();
    const nombre = ESTADO.familiaActual?.nombre || '—';
    document.querySelectorAll('.nombre-familia-ui').forEach((el) => { el.textContent = nombre; });
  }

  // Email de la cuenta: primero el vinculado a este miembro; si no, el del usuario de Firebase.
  async function cargarEmailCuenta() {
    ESTADO.cuentaInfo = null;
    try {
      const q = await db.collection('cuentas').where('miembroId', '==', ESTADO.miembroActual.id).limit(1).get();
      if (!q.empty) ESTADO.cuentaInfo = { email: q.docs[0].data().email, pendiente: q.docs[0].data().emailPendiente };
    } catch (error) { /* sin permisos: se usa el respaldo */ }
    const u = firebase.auth().currentUser;
    if (!ESTADO.cuentaInfo && u && !u.isAnonymous && u.email) ESTADO.cuentaInfo = { email: u.email };
    if (ESTADO.cuentaInfo && u && !u.isAnonymous && u.email === ESTADO.cuentaInfo.email) ESTADO.cuentaInfo.verificado = u.emailVerified;
    if (!ESTADO.cuentaInfo?.pendiente) ESTADO.passwordEmailPendiente = null;
    actualizarResumenAjustes();
  }

  // El enlace de confirmación se abre en otra pestaña, así que la app no se entera
  // sola. Mientras haya un cambio pendiente se comprueba al volver a la app y cada
  // pocos segundos; al confirmarse, se actualiza la ficha y la pantalla.
  let intentosComprobarEmail = 0;
  let comprobandoEmail = false;
  async function comprobarCambioEmail() {
    const pendiente = ESTADO.cuentaInfo?.pendiente;
    if (!pendiente || comprobandoEmail || !ESTADO.miembroActual?.id) return;
    comprobandoEmail = true;
    try {
      let confirmado = false;
      const u = firebase.auth().currentUser;
      if (u && !u.isAnonymous) {
        try { await u.reload(); confirmado = firebase.auth().currentUser?.email === pendiente; } catch { /* el token caduca al confirmarse */ }
      }
      if (!confirmado && ESTADO.passwordEmailPendiente) {
        // iniciarSesionCuenta prueba el correo nuevo y, si entra, actualiza la ficha.
        await iniciarSesionCuenta(ESTADO.miembroActual.id, ESTADO.passwordEmailPendiente);
        confirmado = true;
      } else if (confirmado) {
        const q = await db.collection('cuentas').where('miembroId', '==', ESTADO.miembroActual.id).limit(1).get();
        if (!q.empty) {
          await q.docs[0].ref.update({
            email: pendiente,
            emailAnterior: q.docs[0].data().email,
            emailPendiente: firebase.firestore.FieldValue.delete(),
          });
        }
      }
      if (confirmado) {
        ESTADO.passwordEmailPendiente = null;
        await cargarEmailCuenta();
        mostrarToast('Correo actualizado', 'exito');
      }
    } catch (error) {
      if (!['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(error.code)) {
        console.warn('[Family Neat] Comprobando el cambio de correo:', error.code || error.message);
      }
    } finally {
      comprobandoEmail = false;
    }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) comprobarCambioEmail(); });
  window.addEventListener('focus', comprobarCambioEmail);
  setInterval(() => {
    if (document.hidden || !ESTADO.cuentaInfo?.pendiente || intentosComprobarEmail >= 60) return;
    intentosComprobarEmail += 1;
    comprobarCambioEmail();
  }, 8000);

  function actualizarResumenAjustes(datos = {}) {
    const poner = (id, texto) => { const el = document.getElementById(id); if (el) el.textContent = texto; };
    const nombreFamilia = ESTADO.familiaActual?.nombre || '—';
    const email = ESTADO.cuentaInfo?.email || '';
    poner('ajustes-resumen-usuario', ESTADO.miembroActual?.nombre || '—');
    poner('ajustes-resumen-email', email || 'Email no disponible');
    poner('ajustes-resumen-familia', ESTADO.familiaActual?.nombre ? `🏠 ${nombreFamilia}` : '—');
    poner('ajustes-valor-familia', nombreFamilia);
    poner('ajustes-valor-nombre', ESTADO.miembroActual?.nombre || '—');
    const pendiente = ESTADO.cuentaInfo?.pendiente;
    poner('ajustes-valor-email', email || 'No disponible (cuenta creada antes de esta versión)');
    const insignia = document.getElementById('ajustes-insignia-email');
    if (insignia) {
      const conocido = typeof ESTADO.cuentaInfo?.verificado === 'boolean';
      insignia.hidden = !conocido && !pendiente;
      if (pendiente) {
        insignia.textContent = ESTADO.passwordEmailPendiente
          ? `Por confirmar: ${pendiente}`
          : `Por confirmar: ${pendiente} (si ya lo confirmaste, vuelve a entrar con tu contraseña)`;
        insignia.classList.remove('insignia-ok');
      } else if (conocido) {
        insignia.textContent = ESTADO.cuentaInfo.verificado ? '✓ Verificado' : 'Sin verificar';
        insignia.classList.toggle('insignia-ok', ESTADO.cuentaInfo.verificado);
      }
    }
    actualizarNombreFamiliaUI();

    if (Object.keys(datos).length === 0) return;
    const modo = datos.modoPago === 'paga'
      ? 'Paga fija por hijo'
      : 'Dinero por tarea';
    poner('ajustes-valor-pago', modo);
    poner('ajustes-valor-recompensa', `Cierra el ${DIAS_RANKING[datos.rankingDia ?? 1]} a las ${datos.rankingHora || '00:00'}`);
  }

  function inicializarAjustesUI() {
    document.body.addEventListener('click', (evento) => {
      const abrir = evento.target.closest('[data-abrir-modal]');
      if (abrir) {
        if (abrir.dataset.abrirModal === 'modal-ajustes-pago') renderizarPagasHijos();
        if (abrir.dataset.abrirModal === 'modal-ajustes-email') comprobarCambioEmail();
        if (abrir.dataset.abrirModal === 'modal-ajustes-usuario') {
          document.getElementById('ajustes-nombre-usuario').value = ESTADO.miembroActual?.nombre || '';
        }
        document.getElementById(abrir.dataset.abrirModal)?.showModal();
        return;
      }
      const cerrar = evento.target.closest('[data-cerrar-modal]');
      if (cerrar) cerrar.closest('dialog')?.close();
    });

    // Cerrar al pulsar fuera. Solo cuando el clic es en el propio <dialog> (el fondo),
    // así Enter dentro de un formulario no lo cierra por error.
    ['modal-ajustes-familia', 'modal-ajustes-pago', 'modal-ajustes-recompensa', 'modal-ajustes-password', 'modal-ajustes-usuario', 'modal-ajustes-email', 'modal-foto-familia', 'modal-estancias', 'modal-automatizacion', 'modal-nueva-automatizacion',
     'modal-restablecer-pin', 'modal-recuperar-password', 'modal-recuperar-codigo', 'modal-recuperar-pin'].forEach((id) => {
      const modal = document.getElementById(id);
      modal?.addEventListener('click', (evento) => {
        if (evento.target !== modal) return;
        const r = modal.getBoundingClientRect();
        const fuera = evento.clientX < r.left || evento.clientX > r.right || evento.clientY < r.top || evento.clientY > r.bottom;
        if (fuera) modal.close();
      });
      modal?.addEventListener('close', () => {
        modal.querySelectorAll('form').forEach((f) => {
          f.reset();
          f.querySelectorAll('.con-error').forEach((c) => c.classList.remove('con-error'));
          f.querySelectorAll('.campo-error').forEach((c) => c.classList.remove('campo-error'));
        });
        // Si es de ajustes, los campos con datos guardados se vuelven a rellenar solos con el próximo snapshot.
        const nombre = document.getElementById('ajustes-nombre-familia');
        if (nombre && ESTADO.familiaActual) nombre.value = ESTADO.familiaActual.nombre || '';
      });
    });
  }

  function inicializarRestablecerPin() {
    const modal = document.getElementById('modal-restablecer-pin');
    const form = document.getElementById('form-restablecer-pin');
    const select = document.getElementById('pin-reset-hijo');

    document.getElementById('btn-abrir-restablecer-pin')?.addEventListener('click', () => {
      const hijos = (ESTADO.hijosFamiliaCache || []).filter((h) => !h.sinDispositivo);
      if (!hijos.length) { mostrarToast('Todavía no tienes hijos con PIN', 'info'); return; }
      select.innerHTML = hijos.map((h) => `<option value="${h.id}">${escaparHTML(h.nombre)}</option>`).join('');
      modal?.showModal();
    });

    form?.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const pin = document.getElementById('pin-reset-nuevo').value.trim();
      if (!/^\d{4}$/.test(pin)) { validarFormulario(form); mostrarToast('El PIN debe tener 4 números', 'error'); return; }
      const boton = form.querySelector('button[type="submit"]');
      boton.disabled = true;
      try {
        await refFamilia().collection('miembros').doc(select.value).update({ secretoHash: await hashTexto(pin) });
        const nombre = select.options[select.selectedIndex]?.textContent || 'tu hijo/a';
        mostrarToast(`PIN de ${nombre} actualizado`, 'exito');
        modal?.close();
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo cambiar el PIN', 'error');
      } finally {
        boton.disabled = false;
      }
    });
  }

  /* ================================================================
     19. ARRANQUE DE LA APP
     ================================================================ */
  /* ================================================================
     ELIMINAR CUENTA (30 días de espera)
     ================================================================ */
  const DIAS_ESPERA = 30;
  const MS_DIA = 24 * 60 * 60 * 1000;

  // Hora del servidor: así un reloj mal puesto no puede adelantar el borrado.
  async function horaServidor(fRef) {
    await fRef.update({ horaComprobada: firebase.firestore.FieldValue.serverTimestamp() });
    const doc = await fRef.get({ source: 'server' });
    return doc.data().horaComprobada.toMillis();
  }

  function vigilarEliminacion() {
    const fRef = refFamilia();
    ESTADO.listenersActivos.push(fRef.onSnapshot(async (doc) => {
      const pedida = doc.data()?.eliminacionSolicitada;
      const aviso = document.getElementById('aviso-eliminacion');
      const boton = document.getElementById('btn-eliminar-cuenta');
      aviso.hidden = !pedida;
      boton.hidden = !!pedida;
      if (!pedida || doc.metadata.hasPendingWrites) return;
      const limite = pedida.toMillis() + DIAS_ESPERA * MS_DIA;
      const dias = Math.max(0, Math.ceil((limite - Date.now()) / MS_DIA));
      document.getElementById('aviso-eliminacion-texto').textContent =
        `La cuenta se eliminará el ${new Date(limite).toLocaleDateString('es-ES')} (quedan ${dias} días).`;
      if (dias > 0 || ESTADO.miembroActual?.rol !== 'padre') return;
      try {
        if (await horaServidor(fRef) >= limite) await borrarFamiliaCompleta(fRef);
      } catch (error) {
        console.error('No se pudo completar la eliminación:', error);
      }
    }));
  }

  async function borrarFamiliaCompleta(fRef) {
    limpiarListeners();
    for (const nombre of ['tareas', 'tareas_completadas', 'movimientos', 'objetivos', 'miembros']) {
      const snap = await fRef.collection(nombre).get();
      for (const d of snap.docs) await d.ref.delete();
    }
    const usuario = firebase.auth().currentUser;
    const cuentas = await db.collection('cuentas').where('familiaId', '==', fRef.id).get();
    const esTitular = cuentas.docs.some((d) => d.id === usuario?.uid);
    for (const d of cuentas.docs) await d.ref.delete();
    await fRef.delete();
    // Si Firebase exige un inicio de sesión reciente, lo completa la Cloud Function.
    if (esTitular) await usuario.delete().catch((e) => console.warn(e.code));
    cerrarSesion();
    mostrarToast('La cuenta se ha eliminado', 'info');
  }

  function inicializarEliminarCuenta() {
    const modal = document.getElementById('modal-eliminar-cuenta');
    const form = document.getElementById('form-eliminar-cuenta');

    document.getElementById('btn-eliminar-cuenta').addEventListener('click', () => {
      form.reset();
      modal.showModal();
    });

    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!validarFormulario(form)) return;
      const password = document.getElementById('eliminar-password').value;
      const enviar = form.querySelector('[type="submit"]');
      enviar.disabled = true;
      try {
        await iniciarSesionCuenta(ESTADO.miembroActual.id, password);
        await refFamilia().update({ eliminacionSolicitada: firebase.firestore.FieldValue.serverTimestamp() });
        modal.close();
        mostrarToast('Eliminación programada dentro de 30 días', 'info');
      } catch (error) {
        console.error(error);
        mostrarToast(mensajeErrorRecuperacion(error), 'error');
      } finally {
        enviar.disabled = false;
      }
    });

    document.getElementById('btn-cancelar-eliminacion').addEventListener('click', async () => {
      try {
        await refFamilia().update({ eliminacionSolicitada: firebase.firestore.FieldValue.delete() });
        mostrarToast('Eliminación cancelada', 'exito');
      } catch (error) {
        console.error(error);
        mostrarToast('No se pudo cancelar. Inténtalo de nuevo', 'error');
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    inicializarNavegacion();
    inicializarEliminarCuenta();
    inicializarFormulariosBasicos();
    inicializarModalesFamilia();
    inicializarLoginPerfiles();
    inicializarPanelPadre();
    inicializarAjustesPadre();
    inicializarModalAjusteSaldo(); // Removida la duplicación
    inicializarPanelHijo();
    inicializarModalTransferencia();
    inicializarMostrarContrasenas();
    inicializarSelectorAvatarAnimal();
    inicializarFotoPerfil();
    inicializarLogoAdulto();
    inicializarRecortadorFoto();
    inicializarMenuPerfil();
    inicializarModalAportarObjetivo();
    inicializarVerificacionEmail();
    inicializarAjustesUI();
    inicializarFotoFamilia();
    inicializarNotificaciones();
    inicializarAutomatizacion();
    inicializarEstancias();
    // Si la app sigue abierta al cambiar de semana, se revisa al volver a ella.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && ESTADO.familiaActual && ESTADO.miembroActual) {
        comprobarYReiniciarRankingSemanal(ESTADO.familiaActual.id);
        revisarTareasVencidas();
        generarTareasAutomaticas();
        revisarPagas();
      }
    });
    inicializarRestablecerPin();
    inicializarAccesoHijo();
    inicializarOpcionesTarea();
    inicializarMultiHijos();
    inicializarRecuperacion();

    inicializarCasillasAutoAvance('.pin-box', () => {
      document.getElementById('form-autenticacion')?.requestSubmit();
    });

    const pantallaCargando = document.getElementById('pantalla-cargando');
    
    inicializarFirebase()
      .then(async () => {
        firebaseListo = true;
        const conSesion = await intentarRestaurarSesion(); // Si hay sesión, entra directo
        const solicitud = JSON.parse(localStorage.getItem(CLAVE_ACCESO) || 'null');
        if (!conSesion && solicitud) esperarAcceso(solicitud);
        console.log('[FN] 4 datos cargados', Math.round(performance.now()), 'ms');
      })
      .catch(() => { 
        mostrarToast('No se pudo conectar con la base de datos. Revisa firebase-config.js', 'error'); 
      })
      .finally(() => { 
        if (pantallaCargando) pantallaCargando.style.display = 'none'; 
      });
  }); // <-- Corrección: Cierre correcto del addEventListener

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

})(); // <-- Corrección: Cierre correcto de la IIFE global