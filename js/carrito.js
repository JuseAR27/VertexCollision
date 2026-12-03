let estadoCarritoActual = {
  items: [],
  subtotal: 0,
  total: 0,
  total_unidades: 0
};

document.addEventListener('DOMContentLoaded', async () => {
  configurarEventosCarrito();
  await cargarYRenderizarCarrito();
});

function escaparHTML(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function mostrarAlertaCarrito(mensaje, tipo = 'error') {
  const alerta = document.getElementById('carrito-alerta');
  if (!alerta) return;

  if (!mensaje) {
    alerta.style.display = 'none';
    alerta.textContent = '';
    return;
  }

  const estilos = {
    error: { bg: 'rgba(248, 81, 73, 0.14)', border: '#f85149', color: '#ff7b72' },
    info: { bg: 'rgba(56, 139, 253, 0.14)', border: '#388bfd', color: '#79c0ff' },
    ok: { bg: 'rgba(63, 185, 80, 0.14)', border: '#3fb950', color: '#56d364' }
  };
  const estilo = estilos[tipo] || estilos.error;

  alerta.style.display = 'block';
  alerta.style.background = estilo.bg;
  alerta.style.border = `1px solid ${estilo.border}`;
  alerta.style.color = estilo.color;
  alerta.textContent = mensaje;
}

async function cargarYRenderizarCarrito() {
  const contenedor = document.getElementById('contenedor-carrito');
  if (!contenedor) return;

  try {
    const estado = await VertexDB.obtenerCarritoAPI();
    renderizarCarrito(estado);
  } catch (err) {
    mostrarAlertaCarrito(err.message || 'Error al cargar el carrito.', 'error');
    contenedor.innerHTML = '<p>No se pudo cargar tu carrito en este momento.</p>';
  }
}

function renderizarCarrito(estado) {
  estadoCarritoActual = estado || { items: [], subtotal: 0, total: 0, total_unidades: 0 };

  const contenedor = document.getElementById('contenedor-carrito');
  const spanSubtotal = document.getElementById('monto-subtotal');
  const spanTotal = document.getElementById('monto-total');
  const spanUnidades = document.getElementById('total-unidades');
  const btnComprar = document.getElementById('btn-comprar');

  const items = estadoCarritoActual.items || [];
  contenedor.innerHTML = '';

  if (items.length === 0) {
    contenedor.innerHTML = `
      <div style="text-align: center; padding: 30px; background: #161b22; border: 1px solid #30363d; border-radius: 10px;">
        <p style="margin-bottom: 14px;">Tu carrito está vacío. ¡Visita el catálogo para agregar refacciones!</p>
        <a href="catalogo.html" class="btn-accion" style="display: inline-block; text-decoration: none;">Ir al Catálogo</a>
      </div>
    `;
    if (spanSubtotal) spanSubtotal.textContent = '0.00';
    if (spanTotal) spanTotal.textContent = '0.00';
    if (spanUnidades) spanUnidades.textContent = '0';
    if (btnComprar) {
      btnComprar.disabled = true;
      btnComprar.style.opacity = '0.5';
      btnComprar.style.cursor = 'not-allowed';
    }
    return;
  }

  let hayProblemaStock = false;

  items.forEach((item) => {
    const divItem = document.createElement('div');
    divItem.classList.add('item-carrito');

    const precio = Number(item.precio ?? item.precio_unitario ?? 0);
    const cantidad = Number(item.cantidad ?? 1);
    const stock = Number(item.stock ?? 0);
    const subtotalItem = Number(item.subtotal_item ?? (precio * cantidad));
    const stockExcedido = stock <= 0 || cantidad > stock;

    if (stockExcedido) {
      hayProblemaStock = true;
    }

    const avisoStockHTML = stock <= 0
      ? `<p style="color: #f85149; font-weight: bold; margin: 4px 0;">Sin existencias disponibles. Elimina este artículo para continuar.</p>`
      : cantidad > stock
        ? `<p style="color: #f85149; font-weight: bold; margin: 4px 0;">Stock insuficiente (solo quedan ${stock} unidades).</p>`
        : `<p style="color: #3fb950; font-size: 0.85rem; margin: 4px 0;">Disponible (${stock} en inventario)</p>`;

    divItem.innerHTML = `
      <div class="item-info" style="display: flex; gap: 14px; align-items: center;">
        <img
          src="${escaparHTML(item.imagen || 'img/pieza.jpg')}"
          alt="${escaparHTML(item.nombre)}"
          style="width: 78px; height: 78px; object-fit: cover; border-radius: 8px; background: #fff; flex-shrink: 0;"
        >
        <div>
          <h4 style="margin: 0 0 4px 0;">
            <a href="producto.html?id=${item.id}" style="color: inherit; text-decoration: none;">${escaparHTML(item.nombre)}</a>
          </h4>
          <p style="margin: 2px 0; font-size: 0.85rem; color: #8b949e;">
            ${escaparHTML(item.categoria || '')}${item.marca ? ` | ${escaparHTML(item.marca)}` : ''}
          </p>
          <p style="margin: 4px 0;">Precio Unitario: $${precio.toFixed(2)} MXN</p>
          <p style="margin: 4px 0;"><strong>Subtotal: $${subtotalItem.toFixed(2)} MXN</strong></p>
          ${avisoStockHTML}
        </div>
      </div>

      <div class="item-controles" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
        <label for="cant-${item.id}">Cant:</label>
        <button type="button" class="btn-restar" data-id="${item.id}" style="padding: 4px 10px; cursor: pointer;">-</button>
        <input
          id="cant-${item.id}"
          type="number"
          min="1"
          max="${Math.max(stock, 1)}"
          value="${cantidad}"
          class="input-cantidad"
          data-id="${item.id}"
          data-stock="${stock}"
        >
        <button type="button" class="btn-sumar" data-id="${item.id}" style="padding: 4px 10px; cursor: pointer;">+</button>
        <button type="button" class="btn-eliminar" data-id="${item.id}">Eliminar</button>
      </div>
    `;

    contenedor.appendChild(divItem);
  });

  const subtotal = Number(estadoCarritoActual.subtotal ?? 0);
  const total = Number(estadoCarritoActual.total ?? subtotal);
  const totalUnidades = Number(estadoCarritoActual.total_unidades ?? 0);

  if (spanSubtotal) spanSubtotal.textContent = subtotal.toFixed(2);
  if (spanTotal) spanTotal.textContent = total.toFixed(2);
  if (spanUnidades) spanUnidades.textContent = String(totalUnidades);

  if (hayProblemaStock) {
    mostrarAlertaCarrito('Uno o más productos superan el inventario disponible. Ajusta las cantidades antes de pagar.', 'error');
  }

  if (btnComprar) {
    btnComprar.disabled = hayProblemaStock;
    btnComprar.style.opacity = hayProblemaStock ? '0.5' : '1';
    btnComprar.style.cursor = hayProblemaStock ? 'not-allowed' : 'pointer';
  }
}

function configurarEventosCarrito() {
  const contenedor = document.getElementById('contenedor-carrito');
  const btnComprar = document.getElementById('btn-comprar');

  if (contenedor) {
    contenedor.addEventListener('change', async (evento) => {
      if (!evento.target.classList.contains('input-cantidad')) return;

      const idProducto = evento.target.getAttribute('data-id');
      const nuevaCantidad = parseInt(evento.target.value, 10);

      if (!Number.isInteger(nuevaCantidad) || nuevaCantidad < 1) {
        mostrarAlertaCarrito('La cantidad mínima es 1 unidad.', 'error');
        renderizarCarrito(estadoCarritoActual);
        return;
      }

      await procesarActualizacionCantidad(idProducto, nuevaCantidad);
    });

    // Botones +, - y Eliminar
    contenedor.addEventListener('click', async (evento) => {
      const btnEliminar = evento.target.closest('.btn-eliminar');
      if (btnEliminar) {
        const idProducto = btnEliminar.getAttribute('data-id');
        try {
          mostrarAlertaCarrito('');
          const nuevoEstado = await VertexDB.eliminarDelCarrito(idProducto);
          renderizarCarrito(nuevoEstado);
        } catch (err) {
          mostrarAlertaCarrito(err.message || 'No se pudo eliminar el producto.', 'error');
        }
        return;
      }

      const btnSumar = evento.target.closest('.btn-sumar');
      if (btnSumar) {
        const idProducto = btnSumar.getAttribute('data-id');
        const item = estadoCarritoActual.items.find((i) => String(i.id) === String(idProducto));
        if (!item) return;
        await procesarActualizacionCantidad(idProducto, Number(item.cantidad) + 1);
        return;
      }

      const btnRestar = evento.target.closest('.btn-restar');
      if (btnRestar) {
        const idProducto = btnRestar.getAttribute('data-id');
        const item = estadoCarritoActual.items.find((i) => String(i.id) === String(idProducto));
        if (!item) return;
        if (Number(item.cantidad) <= 1) return;
        await procesarActualizacionCantidad(idProducto, Number(item.cantidad) - 1);
      }
    });
  }

  // Boton Proceder al Pago
  if (btnComprar) {
    btnComprar.addEventListener('click', async () => {
      mostrarAlertaCarrito('');

      if (!estadoCarritoActual.items || estadoCarritoActual.items.length === 0) {
        mostrarAlertaCarrito('Tu carrito está vacío.', 'error');
        return;
      }

      const usuario = VertexDB.obtenerSesionActual();
      if (!usuario) {
        alert('Debes iniciar sesión o registrarte para continuar al pago.');
        window.location.href = 'login.html';
        return;
      }

      btnComprar.disabled = true;
      btnComprar.textContent = 'Validando inventario...';

      try {
        const estadoActualizado = await VertexDB.obtenerCarritoAPI();
        renderizarCarrito(estadoActualizado);

        const sinStock = (estadoActualizado.items || []).some(
          (item) => Number(item.stock) <= 0 || Number(item.cantidad) > Number(item.stock)
        );

        if (!estadoActualizado.items.length || sinStock) {
          btnComprar.textContent = 'Proceder al Pago';
          return;
        }

        window.location.href = 'checkout.html';
      } catch (err) {
        mostrarAlertaCarrito(err.message || 'No se pudo validar tu carrito.', 'error');
        btnComprar.disabled = false;
        btnComprar.textContent = 'Proceder al Pago';
      }
    });
  }
}

async function procesarActualizacionCantidad(idProducto, nuevaCantidad) {
  try {
    mostrarAlertaCarrito('');
    const nuevoEstado = await VertexDB.actualizarCantidad(idProducto, nuevaCantidad);
    renderizarCarrito(nuevoEstado);
  } catch (err) {
    mostrarAlertaCarrito(err.message || 'No se pudo actualizar la cantidad.', 'error');
    renderizarCarrito(estadoCarritoActual);
  }
}
