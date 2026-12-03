let datosCheckout = {
  usuario: null,
  carrito: null,
  metodos_envio: [],
  direcciones: [],
  envioSeleccionado: null
};

document.addEventListener('DOMContentLoaded', async () => {
  const sesion = VertexDB.obtenerSesionActual();
  if (!sesion) {
    alert('Debes iniciar sesión para continuar con tu compra.');
    window.location.href = 'login.html';
    return;
  }

  await inicializarCheckout();
});

function escaparHTML(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function mostrarAlertaCheckout(mensaje, tipo = 'error') {
  const alerta = document.getElementById('checkout-alerta');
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

async function inicializarCheckout() {
  try {
    const opciones = await VertexDB.obtenerOpcionesCheckout();
    datosCheckout.usuario = opciones.usuario;
    datosCheckout.carrito = opciones.carrito;
    datosCheckout.metodos_envio = opciones.metodos_envio || [];
    datosCheckout.direcciones = opciones.direcciones || [];

    if (!datosCheckout.carrito || !datosCheckout.carrito.items || datosCheckout.carrito.items.length === 0) {
      alert('Tu carrito está vacío. Agrega productos antes de pasar al checkout.');
      window.location.href = 'catalogo.html';
      return;
    }

    const haySinStock = datosCheckout.carrito.items.some(
      (i) => Number(i.stock) <= 0 || Number(i.cantidad) > Number(i.stock)
    );
    if (haySinStock) {
      alert('Uno o más productos de tu carrito exceden el stock disponible. Ajústalos en el carrito.');
      window.location.href = 'carrito.html';
      return;
    }

    rellenarDatosCliente();
    configurarDireccionesGuardadas();
    renderizarMetodosEnvio();
    renderizarResumenCompra();
    inicializarBotonesPayPal();
  } catch (err) {
    mostrarAlertaCheckout(err.message || 'No se pudo cargar la información de checkout.');
  }
}

function rellenarDatosCliente() {
  const u = datosCheckout.usuario || VertexDB.obtenerSesionActual();
  document.getElementById('chk-nombre').value = u.nombre_completo || '';
  document.getElementById('chk-correo').value = u.correo || '';
  document.getElementById('chk-telefono').value = u.telefono || '';
}

function configurarDireccionesGuardadas() {
  const bloque = document.getElementById('bloque-direcciones-guardadas');
  const select = document.getElementById('chk-direccion-guardada');
  const camposNueva = document.getElementById('campos-nueva-direccion');

  if (!datosCheckout.direcciones.length) return;

  bloque.style.display = 'flex';
  select.innerHTML =
    datosCheckout.direcciones
      .map(
        (d) =>
          `<option value="${d.id_direccion}">${escaparHTML(d.calle)}, ${escaparHTML(d.ciudad)} (CP ${escaparHTML(d.codigo_postal)})</option>`
      )
      .join('') +
    '<option value="nueva">+ Registrar una nueva dirección</option>';

  // Por defecto selecciona la dirección más reciente
  camposNueva.style.display = 'none';

  select.addEventListener('change', () => {
    camposNueva.style.display = select.value === 'nueva' ? 'block' : 'none';
  });
}

function renderizarMetodosEnvio() {
  const contenedor = document.getElementById('lista-metodos-envio');
  const metodos = datosCheckout.metodos_envio;

  if (!metodos.length) {
    contenedor.innerHTML = '<p style="color: #f85149;">No hay métodos de envío disponibles.</p>';
    return;
  }

  datosCheckout.envioSeleccionado = metodos[0];

  contenedor.innerHTML = metodos
    .map(
      (m, index) => `
      <label class="opcion-envio">
        <span>
          <input type="radio" name="metodo_envio" value="${m.id_metodo_envio}" ${index === 0 ? 'checked' : ''}>
          <strong>${escaparHTML(m.nombre)}</strong>
        </span>
        <span>$${Number(m.costo_adicional).toFixed(2)} MXN</span>
      </label>
    `
    )
    .join('');

  contenedor.querySelectorAll('input[name="metodo_envio"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      const id = Number(e.target.value);
      datosCheckout.envioSeleccionado = metodos.find((m) => Number(m.id_metodo_envio) === id) || metodos[0];
      actualizarTotales();
    });
  });
}

function renderizarResumenCompra() {
  const contenedor = document.getElementById('resumen-articulos');
  const items = datosCheckout.carrito.items || [];

  contenedor.innerHTML = items
    .map(
      (item) => `
      <div class="resumen-item">
        <div class="resumen-item-info">
          <img src="${escaparHTML(item.imagen || 'img/pieza.jpg')}" alt="${escaparHTML(item.nombre)}">
          <div>
            <div style="font-weight: 600; color: #f0f6fc;">${escaparHTML(item.nombre)}</div>
            <small style="color: #8b949e;">${item.cantidad} x $${Number(item.precio).toFixed(2)} MXN</small>
          </div>
        </div>
        <strong>$${Number(item.subtotal_item).toFixed(2)}</strong>
      </div>
    `
    )
    .join('');

  actualizarTotales();
}

function actualizarTotales() {
  const subtotal = Number(datosCheckout.carrito?.subtotal || 0);
  const costoEnvio = Number(datosCheckout.envioSeleccionado?.costo_adicional || 0);
  const nombreEnvio = datosCheckout.envioSeleccionado?.nombre || '--';
  const total = Number((subtotal + costoEnvio).toFixed(2));

  document.getElementById('chk-subtotal').textContent = `$${subtotal.toFixed(2)} MXN`;
  document.getElementById('chk-envio-nombre').textContent = nombreEnvio;
  document.getElementById('chk-envio-costo').textContent = `$${costoEnvio.toFixed(2)} MXN`;
  document.getElementById('chk-total').textContent = `$${total.toFixed(2)} MXN`;
}

function obtenerPayloadFormulario() {
  const telefono = document.getElementById('chk-telefono').value.trim();
  const selectDir = document.getElementById('chk-direccion-guardada');
  const usarGuardada = datosCheckout.direcciones.length > 0 && selectDir && selectDir.value !== 'nueva';

  if (!telefono || telefono.length < 7) {
    throw new Error('Ingresa un número de teléfono de contacto válido.');
  }

  if (!datosCheckout.envioSeleccionado) {
    throw new Error('Selecciona un método de envío.');
  }

  const payload = {
    telefono,
    id_metodo_envio: datosCheckout.envioSeleccionado.id_metodo_envio
  };

  if (usarGuardada) {
    payload.id_direccion = Number(selectDir.value);
  } else {
    const calle = document.getElementById('chk-calle').value.trim();
    const ciudad = document.getElementById('chk-ciudad').value.trim();
    const codigo_postal = document.getElementById('chk-cp').value.trim();

    if (!calle || !ciudad || !codigo_postal) {
      throw new Error('Completa todos los campos de la dirección de entrega (calle, ciudad y código postal).');
    }

    payload.direccion = { calle, ciudad, codigo_postal };
  }

  return payload;
}

function inicializarBotonesPayPal() {
  const estadoTexto = document.getElementById('paypal-estado');

  if (typeof window.paypal === 'undefined') {
    mostrarAlertaCheckout('No se pudo cargar el SDK de PayPal. Verifica tu conexión a internet.');
    return;
  }

  window.paypal
    .Buttons({
      onClick(data, actions) {
        mostrarAlertaCheckout('');
        try {
          obtenerPayloadFormulario();
          return actions.resolve();
        } catch (err) {
          mostrarAlertaCheckout(err.message, 'error');
          return actions.reject();
        }
      },

      async createOrder(data, actions) {
        try {
          estadoTexto.textContent = 'Validando inventario y preparando pago...';
          const payload = obtenerPayloadFormulario();
          const pagoValidado = await VertexDB.iniciarPago(payload);

          return actions.order.create({
            purchase_units: [
              {
                description: pagoValidado.descripcion_paypal || 'Compra en Vertex Collision',
                amount: {
                  currency_code: pagoValidado.moneda || 'MXN',
                  value: Number(pagoValidado.total).toFixed(2)
                }
              }
            ]
          });
        } catch (err) {
          estadoTexto.textContent = '';
          mostrarAlertaCheckout(err.message || 'No se pudo iniciar el pago con PayPal.', 'error');
          throw err;
        }
      },

      async onApprove(data, actions) {
        try {
          estadoTexto.textContent = 'Confirmando pago y registrando pedido...';
          const details = await actions.order.capture();
          const payload = obtenerPayloadFormulario();

          const respuesta = await VertexDB.confirmarPago({
            ...payload,
            paypal_order_id: details.id || data.orderID,
            estado_pago: details.status || 'COMPLETED'
          });

          mostrarConfirmacionPedido(respuesta.pedido);
        } catch (err) {
          estadoTexto.textContent = '';
          mostrarAlertaCheckout(
            err.message || 'El pago se capturó pero ocurrió un error al registrar el pedido.',
            'error'
          );
        }
      },

      onCancel() {
        estadoTexto.textContent = '';
        mostrarAlertaCheckout('Pago cancelado. Tu carrito sigue guardado por si deseas intentarlo de nuevo.', 'info');
      },

      onError(error) {
        console.error('Error de PayPal:', error);
        estadoTexto.textContent = '';
        mostrarAlertaCheckout('Ocurrió un error al procesar el pago con PayPal.', 'error');
      }
    })
    .render('#paypal-button-container');
}

function mostrarConfirmacionPedido(pedido) {
  mostrarAlertaCheckout('');
  document.getElementById('checkout-contenido').style.display = 'none';

  const caja = document.getElementById('checkout-confirmacion');
  const detalles = document.getElementById('confirmacion-detalles');

  const listaArticulos = (pedido.articulos || [])
    .map(
      (a) => `
      <li style="display: flex; justify-content: space-between; margin-bottom: 6px;">
        <span>${a.cantidad}x ${escaparHTML(a.nombre)}</span>
        <strong>$${Number(a.subtotal).toFixed(2)} MXN</strong>
      </li>
    `
    )
    .join('');

  detalles.innerHTML = `
    <p style="margin: 6px 0;"><strong>Número de Pedido:</strong> #${pedido.id_pedido}</p>
    <p style="margin: 6px 0;"><strong>Referencia PayPal:</strong> ${escaparHTML(pedido.referencia_pago)}</p>
    <p style="margin: 6px 0;"><strong>Estado del Pedido:</strong> ${escaparHTML(pedido.estado_pedido)}</p>
    <p style="margin: 6px 0;"><strong>Envío:</strong> ${escaparHTML(pedido.metodo_envio)} ($${Number(pedido.costo_envio).toFixed(2)} MXN)</p>
    <p style="margin: 6px 0;"><strong>Entrega en:</strong> ${escaparHTML(pedido.calle)}, ${escaparHTML(pedido.ciudad)}, CP ${escaparHTML(pedido.codigo_postal)}</p>
    <hr style="border-color: #262c36; margin: 12px 0;">
    <ul style="list-style: none; padding: 0; margin: 0 0 12px 0;">${listaArticulos}</ul>
    <p style="font-size: 1.15rem; font-weight: bold; text-align: right; margin: 0; color: #ffffff;">
      Total Pagado: $${Number(pedido.total_pagado).toFixed(2)} MXN
    </p>
  `;

  caja.style.display = 'block';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}