document.addEventListener('DOMContentLoaded', async () => {
  const usuarioActual = VertexDB.obtenerSesionActual();

  if (!usuarioActual) {
    alert('Debes iniciar sesión para ver tus pedidos.');
    window.location.href = 'login.html';
    return;
  }

  await renderizarPedidos();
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

async function renderizarPedidos() {
  const contenedor = document.getElementById('lista-pedidos');
  if (!contenedor) return;

  contenedor.innerHTML = '<div class="tarjeta-pedido"><p>Cargando tu historial de pedidos...</p></div>';

  try {
    const pedidos = await VertexDB.obtenerPedidosUsuario();
    contenedor.innerHTML = '';

    if (!pedidos || pedidos.length === 0) {
      contenedor.innerHTML = `
        <div class="tarjeta-pedido">
          <p>Aún no has realizado ninguna compra.</p>
          <a href="catalogo.html" style="color: #ff5722; font-weight: bold;">Ir al catálogo</a>
        </div>
      `;
      return;
    }

    pedidos.forEach((pedido) => {
      const tarjeta = document.createElement('div');
      tarjeta.classList.add('tarjeta-pedido');

      const listaArticulosHTML = (pedido.articulos || [])
        .map(
          (articulo) => `
          <li>
            <span>${articulo.cantidad}x ${escaparHTML(articulo.nombre)}</span>
            <span>$${Number(articulo.subtotal).toFixed(2)} MXN</span>
          </li>
        `
        )
        .join('');

      tarjeta.innerHTML = `
        <div class="pedido-header">
          <div>
            <h3>Pedido #${pedido.id_pedido}</h3>
            <small>Fecha: ${escaparHTML(formatearFecha(pedido.fecha_pedido))}</small>
          </div>
          <div>
            <span class="estado-badge">${escaparHTML(pedido.estado_pedido)}</span>
          </div>
        </div>
        <div class="pedido-detalles">
          <ul>
            ${listaArticulosHTML}
          </ul>
          <div style="margin: 10px 0; font-size: 0.9rem; color: #8b949e;">
            <p style="margin: 4px 0;"><strong>Envío:</strong> ${escaparHTML(pedido.metodo_envio)} ($${Number(pedido.costo_envio).toFixed(2)} MXN)</p>
            <p style="margin: 4px 0;"><strong>Entrega:</strong> ${escaparHTML(pedido.calle)}, ${escaparHTML(pedido.ciudad)}, CP ${escaparHTML(pedido.codigo_postal)}</p>
            <p style="margin: 4px 0;"><strong>Pago:</strong> ${escaparHTML(pedido.metodo_pago)} (${escaparHTML(pedido.estado_pago || 'Pagado')}) ${pedido.referencia_pago ? `• Ref: ${escaparHTML(pedido.referencia_pago)}` : ''}</p>
          </div>
          <div class="pedido-total">
            Total Pagado: $${Number(pedido.total_pagado).toFixed(2)} MXN
          </div>
        </div>
      `;

      contenedor.appendChild(tarjeta);
    });
  } catch (err) {
    contenedor.innerHTML = `<div class="tarjeta-pedido"><p style="color: #f85149;">${escaparHTML(err.message || 'Error al cargar tus pedidos.')}</p></div>`;
  }
}