document.addEventListener('DOMContentLoaded', async () => {
  const sesion = VertexDB.obtenerSesionActual();

  if (!sesion) {
    alert('Debes iniciar sesión para ver tu perfil.');
    window.location.href = 'login.html';
    return;
  }

  const formulario = document.getElementById('form-perfil');
  const inputNombre = document.getElementById('perfil-nombre');
  const inputCorreo = document.getElementById('perfil-correo');
  const inputTelefono = document.getElementById('perfil-telefono');
  const inputContrasena = document.getElementById('perfil-contrasena');

  if (!formulario) return;

  // Contenedor de mensajes dentro del formulario
  const alerta = document.createElement('div');
  alerta.id = 'perfil-alerta';
  alerta.style.cssText = 'display: none; margin-bottom: 14px; padding: 10px 14px; border-radius: 8px; font-weight: 600; font-size: 0.92rem;';
  formulario.insertBefore(alerta, formulario.querySelector('.grupo-input'));

  function mostrarMensaje(texto, tipo = 'ok') {
    if (!texto) {
      alerta.style.display = 'none';
      return;
    }
    const esError = tipo === 'error';
    alerta.style.display = 'block';
    alerta.style.background = esError ? 'rgba(248, 81, 73, 0.14)' : 'rgba(63, 185, 80, 0.14)';
    alerta.style.border = `1px solid ${esError ? '#f85149' : '#3fb950'}`;
    alerta.style.color = esError ? '#ff7b72' : '#56d364';
    alerta.textContent = texto;
  }

  // 1. Cargar datos desde SQLite
  let usuarioActual = sesion;
  try {
    usuarioActual = await VertexDB.obtenerPerfil();
  } catch (err) {
    console.warn('Se usan los datos de sesión local:', err.message);
  }

  inputNombre.value = usuarioActual.nombre_completo || '';
  inputCorreo.value = usuarioActual.correo || '';
  inputTelefono.value = usuarioActual.telefono || '';

  // 2. Guardar cambios en SQLite
  formulario.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    mostrarMensaje('');

    const nombre_completo = inputNombre.value.trim();
    const telefono = inputTelefono.value.trim();
    const contrasena = inputContrasena.value;

    if (!nombre_completo) {
      mostrarMensaje('El nombre completo no puede estar vacío.', 'error');
      return;
    }

    if (contrasena && contrasena.length < 6) {
      mostrarMensaje('La nueva contraseña debe tener al menos 6 caracteres.', 'error');
      return;
    }

    const btnGuardar = formulario.querySelector('button[type="submit"]');
    const textoOriginal = btnGuardar ? btnGuardar.textContent : 'Guardar Cambios';

    if (btnGuardar) {
      btnGuardar.disabled = true;
      btnGuardar.textContent = 'Guardando...';
    }

    try {
      const payload = { nombre_completo, telefono };
      if (contrasena) payload.contrasena = contrasena;

      await VertexDB.actualizarPerfil(payload);
      inputContrasena.value = '';

      if (typeof window.actualizarBarraNavegacion === 'function') {
        window.actualizarBarraNavegacion();
      }

      mostrarMensaje('¡Perfil actualizado con éxito!', 'ok');
    } catch (err) {
      mostrarMensaje(err.message || 'Ocurrió un error al actualizar el perfil.', 'error');
    } finally {
      if (btnGuardar) {
        btnGuardar.disabled = false;
        btnGuardar.textContent = textoOriginal;
      }
    }
  });
});