let cacheAdmin = {
  usuarioActual: null,
  productos: [],
  pedidos: [],
  usuarios: [],
  categorias: [],
  fabricantes: []
};

document.addEventListener('DOMContentLoaded', async () => {
  // Verificacion de sesión y rol administrador
  const usuarioActual = VertexDB.obtenerSesionActual();
  if (!usuarioActual || usuarioActual.rol !== 'admin') {
    alert('Acceso denegado. Solo los administradores pueden ver esta página.');
    window.location.href = 'index.html';
    return;
  }

  cacheAdmin.usuarioActual = usuarioActual;
  const headerNombre = document.getElementById('admin-nombre-header');
  if (headerNombre) {
    headerNombre.textContent = usuarioActual.nombre_completo;
  }

  configurarNavegacionTabs();
  configurarModalesYEventos();

  try {
    await cargarCatalogosFormulario();
    await Promise.all([
      cargarResumenAdmin(),
      renderizarTablaProductos(),
      renderizarTablaPedidos(),
      renderizarTablaUsuarios()
    ]);
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      alert(err.message || 'No tienes permisos de administrador.');
      window.location.href = 'index.html';
      return;
    }
    mostrarAlertaAdmin(err.message || 'Error al cargar los datos del panel.', 'error');
  }
});

function escaparHTML(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatearFecha(fechaSQL) {
  if (!fechaSQL) return '--';
  const fecha = new Date(fechaSQL.replace(' ', 'T') + 'Z');
  if (Number.isNaN(fecha.getTime())) return fechaSQL;
  return fecha.toLocaleString('es-MX', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function mostrarAlertaAdmin(mensaje, tipo = 'ok') {
  const alerta = document.getElementById('admin-alerta');
  if (!alerta) return;

  if (!mensaje) {
    alerta.style.display = 'none';
    alerta.textContent = '';
    return;
  }

  const estilos = {
    ok: { bg: 'rgba(63, 185, 80, 0.14)', border: '#3fb950', color: '#56d364' },
    error: { bg: 'rgba(248, 81, 73, 0.14)', border: '#f85149', color: '#ff7b72' }
  };
  const estilo = estilos[tipo] || estilos.ok;

  alerta.style.display = 'block';
  alerta.style.background = estilo.bg;
  alerta.style.border = `1px solid ${estilo.border}`;
  alerta.style.color = estilo.color;
  alerta.textContent = mensaje;

  clearTimeout(mostrarAlertaAdmin._timer);
  mostrarAlertaAdmin._timer = setTimeout(() => {
    alerta.style.display = 'none';
  }, 4500);
}

function configurarNavegacionTabs() {
  const botonesTab = document.querySelectorAll('.tab-btn');
  const paneles = document.querySelectorAll('.admin-panel');

  botonesTab.forEach((boton) => {
    boton.addEventListener('click', () => {
      botonesTab.forEach((b) => b.classList.remove('activo'));
      paneles.forEach((p) => p.classList.remove('activo'));
      boton.classList.add('activo');
      const targetId = boton.getAttribute('data-target');
      document.getElementById(targetId)?.classList.add('activo');
    });
  });

  document.getElementById('btn-cerrar-sesion-admin')?.addEventListener('click', (e) => {
    e.preventDefault();
    VertexDB.cerrarSesion();
    window.location.href = 'login.html';
  });
}

async function cargarCatalogosFormulario() {
  const [categorias, fabricantes] = await Promise.all([
    VertexDB.obtenerCategorias(),
    VertexDB.obtenerFabricantes()
  ]);

  cacheAdmin.categorias = categorias;
  cacheAdmin.fabricantes = fabricantes;

  const selCat = document.getElementById('admin-prod-categoria');
  const selMarca = document.getElementById('admin-prod-marca');

  if (selCat) {
    selCat.innerHTML = categorias
      .map((c) => `<option value="${c.id_categoria}">${escaparHTML(c.nombre_categoria)}</option>`)
      .join('');
  }

  if (selMarca) {
    selMarca.innerHTML = fabricantes
      .map((f) => `<option value="${f.id_marca_producto}">${escaparHTML(f.nombre_fabricante)}</option>`)
      .join('');
  }
}

async function cargarResumenAdmin() {
  const resumen = await VertexDB.obtenerResumenAdmin();
  document.getElementById('kpi-productos').textContent = String(resumen.total_productos);
  document.getElementById('kpi-stock-bajo').textContent = String(resumen.stock_bajo);
  document.getElementById('kpi-pedidos').textContent = String(resumen.total_pedidos);
  document.getElementById('kpi-ingresos').textContent = `$${Number(resumen.ingresos_totales).toFixed(2)}`;
  document.getElementById('kpi-usuarios').textContent = `${resumen.usuarios_activos} / ${resumen.total_usuarios}`;
}

function configurarModalesYEventos() {
  // Modal producto
  const modalProd = document.getElementById('modal-producto');
  const formProducto = document.getElementById('form-admin-producto');

  document.getElementById('btn-nuevo-producto')?.addEventListener('click', () => {
    document.getElementById('modal-titulo').textContent = 'Agregar Nuevo Producto';
    formProducto.reset();
    document.getElementById('admin-prod-id').value = '';
    document.getElementById('admin-prod-imagen').value = 'img/pieza.jpg';
    modalProd.style.display = 'flex';
  });

  document.getElementById('btn-cancelar-modal')?.addEventListener('click', () => {
    modalProd.style.display = 'none';
  });

  formProducto?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = parseInt(document.getElementById('admin-prod-id').value, 10) || null;

    const payload = {
      nombre_producto: document.getElementById('admin-prod-nombre').value.trim(),
      precio_unitario: parseFloat(document.getElementById('admin-prod-precio').value),
      stock: parseInt(document.getElementById('admin-prod-stock').value, 10),
      id_categoria: parseInt(document.getElementById('admin-prod-categoria').value, 10),
      id_marca_producto: parseInt(document.getElementById('admin-prod-marca').value, 10),
      numero_parte: document.getElementById('admin-prod-numero').value.trim(),
      imagen: document.getElementById('admin-prod-imagen').value.trim() || 'img/pieza.jpg',
      descripcion: document.getElementById('admin-prod-desc').value.trim()
    };

    try {
      if (id) {
        await VertexDB.actualizarProductoAdmin(id, payload);
        mostrarAlertaAdmin('Producto actualizado correctamente.', 'ok');
      } else {
        await VertexDB.agregarProductoAdmin(payload);
        mostrarAlertaAdmin('Producto registrado correctamente.', 'ok');
      }
      modalProd.style.display = 'none';
      await Promise.all([renderizarTablaProductos(), cargarResumenAdmin()]);
    } catch (err) {
      mostrarAlertaAdmin(err.message || 'No se pudo guardar el producto.', 'error');
    }
  });

  // Modal detalle pedido
  const modalDetallePed = document.getElementById('modal-detalle-pedido');
  document.getElementById('btn-cerrar-detalle-ped')?.addEventListener('click', () => {
    modalDetallePed.style.display = 'none';
  });

  // Modal estado pedido
  const modalPed = document.getElementById('modal-pedido');
  const formPedido = document.getElementById('form-admin-pedido');

  document.getElementById('btn-cancelar-modal-ped')?.addEventListener('click', () => {
    modalPed.style.display = 'none';
  });

  formPedido?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const idPedido = document.getElementById('admin-ped-id').value;
    const nuevoEstado = document.getElementById('admin-ped-estado').value;

    try {
      await VertexDB.actualizarEstadoPedidoAdmin(idPedido, nuevoEstado);
      modalPed.style.display = 'none';
      mostrarAlertaAdmin(`Estado del pedido #${idPedido} actualizado a "${nuevoEstado}".`, 'ok');
      await Promise.all([renderizarTablaPedidos(), cargarResumenAdmin()]);
    } catch (err) {
      mostrarAlertaAdmin(err.message || 'No se pudo actualizar el pedido.', 'error');
    }
  });

  // Modal gestionar usuarios
  const modalUsr = document.getElementById('modal-usuario');
  const formUsuario = document.getElementById('form-admin-usuario');

  document.getElementById('btn-cancelar-modal-usr')?.addEventListener('click', () => {
    modalUsr.style.display = 'none';
  });

  formUsuario?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const idUsuario = document.getElementById('admin-usr-id').value;
    const rol = document.getElementById('admin-usr-rol').value;
    const activo = document.getElementById('admin-usr-activo').value === '1';

    try {
      await VertexDB.actualizarUsuarioAdmin(idUsuario, { rol, activo });
      modalUsr.style.display = 'none';
      mostrarAlertaAdmin('Cuenta de usuario actualizada correctamente.', 'ok');
      await Promise.all([renderizarTablaUsuarios(), cargarResumenAdmin()]);
    } catch (err) {
      mostrarAlertaAdmin(err.message || 'No se pudo actualizar el usuario.', 'error');
    }
  });
}

// Renderizado de la tabla inventario
async function renderizarTablaProductos() {
  const tbody = document.getElementById('tabla-body-productos');
  const productos = await VertexDB.obtenerInventarioAdmin();
  cacheAdmin.productos = productos;
  tbody.innerHTML = '';

  if (!productos.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align: center;">No hay productos en el inventario.</td></tr>';
    return;
  }

  productos.forEach((producto) => {
    const tr = document.createElement('tr');
    const colorStock = producto.stock <= 5 ? '#f85149' : '#3fb950';

    tr.innerHTML = `
      <td>${producto.id_producto}</td>
      <td>
        <strong>${escaparHTML(producto.nombre_producto)}</strong><br>
        <small style="color: #8b949e;">SKU: ${escaparHTML(producto.numero_parte || `VTX-COL-${String(producto.id_producto).padStart(3, '0')}`)}</small>
      </td>
      <td>
        ${escaparHTML(producto.nombre_categoria)}<br>
        <small style="color: #8b949e;">${escaparHTML(producto.nombre_fabricante)}</small>
      </td>
      <td>$${Number(producto.precio_unitario).toFixed(2)}</td>
      <td>
        <div class="stock-control">
          <button type="button" class="btn-stock-mini btn-stock-delta" data-id="${producto.id_producto}" data-delta="-1">-</button>
          <strong style="color: ${colorStock}; min-width: 26px; text-align: center;">${producto.stock}</strong>
          <button type="button" class="btn-stock-mini btn-stock-delta" data-id="${producto.id_producto}" data-delta="1">+</button>
        </div>
      </td>
      <td>
        <button type="button" class="btn-editar btn-editar-prod" data-id="${producto.id_producto}">Editar</button>
      </td>
    `;
    tbody.appendChild(tr);
  });

  tbody.querySelectorAll('.btn-editar-prod').forEach((boton) => {
    boton.addEventListener('click', () => abrirModalEdicionProd(boton.getAttribute('data-id')));
  });

  tbody.querySelectorAll('.btn-stock-delta').forEach((boton) => {
    boton.addEventListener('click', async () => {
      const idProd = parseInt(boton.getAttribute('data-id'), 10);
      const delta = parseInt(boton.getAttribute('data-delta'), 10);
      const prod = cacheAdmin.productos.find((p) => Number(p.id_producto) === idProd);
      if (!prod) return;

      const nuevoStock = Math.max(0, Number(prod.stock) + delta);
      if (nuevoStock === Number(prod.stock)) return;

      try {
        await VertexDB.actualizarProductoAdmin(idProd, { solo_stock: true, stock: nuevoStock });
        await Promise.all([renderizarTablaProductos(), cargarResumenAdmin()]);
      } catch (err) {
        mostrarAlertaAdmin(err.message || 'No se pudo modificar el stock.', 'error');
      }
    });
  });
}

function abrirModalEdicionProd(id) {
  const producto = cacheAdmin.productos.find((p) => Number(p.id_producto) === parseInt(id, 10));
  if (!producto) return;

  document.getElementById('modal-titulo').textContent = `Modificar Producto #${producto.id_producto}`;
  document.getElementById('admin-prod-id').value = producto.id_producto;
  document.getElementById('admin-prod-nombre').value = producto.nombre_producto;
  document.getElementById('admin-prod-precio').value = Number(producto.precio_unitario);
  document.getElementById('admin-prod-stock').value = Number(producto.stock);
  document.getElementById('admin-prod-categoria').value = String(producto.id_categoria);
  document.getElementById('admin-prod-marca').value = String(producto.id_marca_producto);
  document.getElementById('admin-prod-numero').value = producto.numero_parte || '';
  document.getElementById('admin-prod-imagen').value = producto.imagen || 'img/pieza.jpg';
  document.getElementById('admin-prod-desc').value = producto.descripcion || '';

  document.getElementById('modal-producto').style.display = 'flex';
}

// Renderizado de la tabla pedidos
async function renderizarTablaPedidos() {
  const tbody = document.getElementById('tabla-body-pedidos');
  const pedidos = await VertexDB.obtenerPedidosAdmin();
  cacheAdmin.pedidos = pedidos;
  tbody.innerHTML = '';

  if (!pedidos.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align: center;">No hay pedidos registrados.</td></tr>';
    return;
  }

  pedidos.forEach((pedido) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>#${pedido.id_pedido}</strong></td>
      <td>
        ${escaparHTML(pedido.nombre_cliente)}<br>
        <small style="color: #8b949e;">${escaparHTML(pedido.correo_cliente)}</small>
      </td>
      <td>${escaparHTML(formatearFecha(pedido.fecha_pedido))}</td>
      <td><strong>$${Number(pedido.total_pagado).toFixed(2)}</strong></td>
      <td><span class="estado-badge">${escaparHTML(pedido.estado_pedido)}</span></td>
      <td>
        <div class="acciones-fila">
          <button type="button" class="btn-ver-detalle btn-detalle-ped" data-id="${pedido.id_pedido}">Ver detalle</button>
          <button type="button" class="btn-editar btn-editar-ped" data-id="${pedido.id_pedido}" data-estado="${escaparHTML(pedido.estado_pedido)}">Estado</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });

  tbody.querySelectorAll('.btn-detalle-ped').forEach((boton) => {
    boton.addEventListener('click', () => abrirModalDetallePedido(boton.getAttribute('data-id')));
  });

  tbody.querySelectorAll('.btn-editar-ped').forEach((boton) => {
    boton.addEventListener('click', () => {
      document.getElementById('admin-ped-id').value = boton.getAttribute('data-id');
      document.getElementById('admin-ped-estado').value = boton.getAttribute('data-estado');
      document.getElementById('modal-pedido').style.display = 'flex';
    });
  });
}

async function abrirModalDetallePedido(idPedido) {
  const modal = document.getElementById('modal-detalle-pedido');
  const titulo = document.getElementById('detalle-pedido-titulo');
  const contenido = document.getElementById('detalle-pedido-contenido');

  titulo.textContent = `Detalle del Pedido #${idPedido}`;
  contenido.innerHTML = '<p style="color: #8b949e;">Cargando detalle...</p>';
  modal.style.display = 'flex';

  try {
    const pedido = await VertexDB.obtenerDetallePedidoAdmin(idPedido);

    const articulosHTML = (pedido.articulos || [])
      .map(
        (a) => `
        <li>
          <span>${a.cantidad}x ${escaparHTML(a.nombre)} <small style="color: #8b949e;">($${Number(a.precio).toFixed(2)} c/u)</small></span>
          <strong>$${Number(a.subtotal).toFixed(2)} MXN</strong>
        </li>
      `
      )
      .join('');

    contenido.innerHTML = `
      <div class="detalle-bloque">
        <p><strong>Cliente:</strong> ${escaparHTML(pedido.nombre_cliente)} (${escaparHTML(pedido.correo_cliente)})</p>
        <p><strong>Teléfono:</strong> ${escaparHTML(pedido.telefono_cliente || 'No registrado')}</p>
        <p><strong>Dirección de entrega:</strong> ${escaparHTML(pedido.calle)}, ${escaparHTML(pedido.ciudad)}, CP ${escaparHTML(pedido.codigo_postal)}</p>
      </div>
      <div class="detalle-bloque">
        <p><strong>Fecha:</strong> ${escaparHTML(formatearFecha(pedido.fecha_pedido))}</p>
        <p><strong>Estado:</strong> <span class="estado-badge">${escaparHTML(pedido.estado_pedido)}</span></p>
        <p><strong>Envío:</strong> ${escaparHTML(pedido.metodo_envio)} ($${Number(pedido.costo_envio).toFixed(2)} MXN)</p>
        <p><strong>Pago:</strong> ${escaparHTML(pedido.metodo_pago)} (${escaparHTML(pedido.estado_pago || 'Pagado')})</p>
        <p><strong>Referencia PayPal:</strong> ${escaparHTML(pedido.referencia_pago || 'N/A')}</p>
      </div>
      <div class="detalle-bloque">
        <p style="margin-bottom: 8px;"><strong>Artículos del pedido:</strong></p>
        <ul class="detalle-lista">${articulosHTML}</ul>
        <p style="text-align: right; font-size: 1.1rem; color: #ffffff; margin-top: 12px;">
          <strong>Total Pagado: $${Number(pedido.total_pagado).toFixed(2)} MXN</strong>
        </p>
      </div>
    `;
  } catch (err) {
    contenido.innerHTML = `<p style="color: #f85149;">${escaparHTML(err.message || 'No se pudo cargar el detalle.')}</p>`;
  }
}

// Renderizado de la tabla usuarios
async function renderizarTablaUsuarios() {
  const tbody = document.getElementById('tabla-body-usuarios');
  const usuarios = await VertexDB.obtenerUsuariosAdmin();
  cacheAdmin.usuarios = usuarios;
  tbody.innerHTML = '';

  if (!usuarios.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align: center;">No hay usuarios registrados.</td></tr>';
    return;
  }

  usuarios.forEach((usuario) => {
    const esMismoAdmin = Number(usuario.id_usuario) === Number(cacheAdmin.usuarioActual?.id_usuario);
    const colorRol = usuario.rol === 'admin' ? '#ff5722' : '#9ca3af';
    const estadoBadge = usuario.activo
      ? '<span class="badge-activo">Activa</span>'
      : '<span class="badge-inactivo">Desactivada</span>';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${usuario.id_usuario}</td>
      <td>
        <strong>${escaparHTML(usuario.nombre_completo)}</strong><br>
        <small style="color: #8b949e;">Pedidos: ${usuario.total_pedidos}</small>
      </td>
      <td>${escaparHTML(usuario.correo)}</td>
      <td>${escaparHTML(usuario.telefono || '--')}</td>
      <td style="color: ${colorRol}; font-weight: bold; text-transform: capitalize;">${escaparHTML(usuario.rol)}</td>
      <td>${estadoBadge}</td>
      <td>
        ${
          esMismoAdmin
            ? '<small style="color: #8b949e;">Sesión actual</small>'
            : `<button type="button" class="btn-editar btn-editar-usr" data-id="${usuario.id_usuario}">Gestionar</button>`
        }
      </td>
    `;
    tbody.appendChild(tr);
  });

  tbody.querySelectorAll('.btn-editar-usr').forEach((boton) => {
    boton.addEventListener('click', () => abrirModalUsuario(boton.getAttribute('data-id')));
  });
}

function abrirModalUsuario(id) {
  const usuario = cacheAdmin.usuarios.find((u) => Number(u.id_usuario) === parseInt(id, 10));
  if (!usuario) return;

  document.getElementById('admin-usr-id').value = usuario.id_usuario;
  document.getElementById('admin-usr-info').innerHTML = `
    <p><strong>Usuario:</strong> ${escaparHTML(usuario.nombre_completo)}</p>
    <p><strong>Correo:</strong> ${escaparHTML(usuario.correo)}</p>
    <p><strong>Teléfono:</strong> ${escaparHTML(usuario.telefono || 'No registrado')}</p>
    <p><strong>Pedidos realizados:</strong> ${usuario.total_pedidos}</p>
  `;
  document.getElementById('admin-usr-rol').value = usuario.rol;
  document.getElementById('admin-usr-activo').value = usuario.activo ? '1' : '0';

  document.getElementById('modal-usuario').style.display = 'flex';
}