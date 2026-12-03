const API_BASE = '/api';
const SESION_KEY = 'vertex_sesion';
const CARRITO_KEY = 'vertex_carrito';

const VertexDB = {
  KEYS: {
    SESION: SESION_KEY,
    CARRITO: CARRITO_KEY
  },

  init() {
    if (!localStorage.getItem(CARRITO_KEY)) {
      localStorage.setItem(CARRITO_KEY, JSON.stringify([]));
    }
    return true;
  },

  async parseResponse(res, fallbackMsg = 'Error en la comunicación con el servidor') {
    const texto = await res.text();
    let data = {};
    if (texto) {
      try {
        data = JSON.parse(texto);
      } catch (e) {
        data = { error: fallbackMsg };
      }
    }
    if (!res.ok) {
      const error = new Error(data.error || fallbackMsg);
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data;
  },

  getAuthHeaders(extraHeaders = {}) {
    const headers = { ...extraHeaders };
    const sesion = this.obtenerSesionActual();
    if (sesion && sesion.id_usuario) {
      headers['x-usuario-id'] = String(sesion.id_usuario);
    }
    return headers;
  },

  normalizarProducto(p) {
    if (!p) return null;
    const idFinal = p.id_producto ?? p.id;
    const nombreFinal = p.nombre_producto ?? p.nombre ?? '';
    const precioFinal = Number(p.precio_unitario ?? p.precio ?? 0);
    const categoriaFinal = p.nombre_categoria ?? p.categoria ?? '';
    const marcaFinal = p.nombre_fabricante ?? p.marca ?? '';

    return {
      ...p,
      id_producto: idFinal,
      id: idFinal,
      nombre_producto: nombreFinal,
      nombre: nombreFinal,
      precio_unitario: precioFinal,
      precio: precioFinal,
      nombre_categoria: categoriaFinal,
      categoria: categoriaFinal,
      nombre_fabricante: marcaFinal,
      marca: marcaFinal,
      stock: Number(p.stock ?? 0),
      imagen: p.imagen || 'img/pieza.jpg'
    };
  },

  normalizarUsuario(u) {
    if (!u) return null;
    const nombreFinal = u.nombre_completo || u.nombre || 'Usuario';
    const correoFinal = u.correo || u.email || '';
    const idFinal = u.id_usuario || u.id;
    const rolFinal = u.rol || u.role || 'cliente';

    return {
      ...u,
      id_usuario: idFinal,
      id: idFinal,
      nombre_completo: nombreFinal,
      nombre: nombreFinal,
      correo: correoFinal,
      email: correoFinal,
      telefono: u.telefono || '',
      rol: rolFinal,
      role: rolFinal
    };
  },

  // Catalogo y consultas
  async obtenerCategorias() {
    const res = await fetch(`${API_BASE}/categorias`);
    return await this.parseResponse(res, 'Error al cargar categorías');
  },

  async obtenerVehiculos() {
    const res = await fetch(`${API_BASE}/vehiculos`);
    return await this.parseResponse(res, 'Error al cargar vehículos');
  },

  async obtenerProductos(filtros = {}) {
    const params = new URLSearchParams();
    if (filtros.buscar && filtros.buscar.trim() !== '') params.append('buscar', filtros.buscar.trim());
    if (filtros.categoria && filtros.categoria !== 'todas') params.append('categoria', filtros.categoria);
    if (filtros.marca) params.append('marca', filtros.marca);
    if (filtros.modelo) params.append('modelo', filtros.modelo);
    if (filtros.anio) params.append('anio', filtros.anio);
    if (filtros.motor) params.append('motor', filtros.motor);

    const query = params.toString() ? `?${params.toString()}` : '';
    const res = await fetch(`${API_BASE}/productos${query}`);
    const productos = await this.parseResponse(res, 'Error al consultar productos');
    return productos.map((p) => this.normalizarProducto(p));
  },

  async obtenerProductoPorId(id) {
    const res = await fetch(`${API_BASE}/productos/${id}`);
    const producto = await this.parseResponse(res, 'Producto no encontrado');
    return this.normalizarProducto(producto);
  },

  // Usuarios y manejo de sesion
  async registrarUsuario(datos) {
    const res = await fetch(`${API_BASE}/usuarios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos)
    });
    return await this.parseResponse(res, 'Error al registrar usuario');
  },

  async iniciarSesion(correo, contrasena) {
    const carritoInvitado = this.obtenerCarritoLocal();

    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ correo, contrasena })
    });
    const resultado = await this.parseResponse(res, 'Credenciales incorrectas');

    const usuarioNormalizado = this.normalizarUsuario(resultado.usuario);
    localStorage.setItem(SESION_KEY, JSON.stringify(usuarioNormalizado));

    // Si el visitante había agregado productos antes de iniciar sesión, se sincronizan a SQLite
    if (carritoInvitado.length > 0) {
      for (const item of carritoInvitado) {
        try {
          await fetch(`${API_BASE}/carrito`, {
            method: 'POST',
            headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              id_producto: item.id_producto || item.id,
              cantidad: Number(item.cantidad) || 1
            })
          });
        } catch (err) {
          console.warn('No se pudo sincronizar un artículo del carrito local:', err.message);
        }
      }
    }

    try {
      await this.obtenerCarritoAPI();
    } catch (err) {
      console.warn('No se pudo precargar el carrito del servidor:', err.message);
    }

    return usuarioNormalizado;
  },

  obtenerSesionActual() {
    const sesion = localStorage.getItem(SESION_KEY);
    if (!sesion) return null;
    try {
      return this.normalizarUsuario(JSON.parse(sesion));
    } catch (e) {
      localStorage.removeItem(SESION_KEY);
      return null;
    }
  },

  cerrarSesion() {
    localStorage.removeItem(SESION_KEY);
    localStorage.setItem(CARRITO_KEY, JSON.stringify([]));
    if (typeof window.actualizarContadorCarrito === 'function') {
      window.actualizarContadorCarrito();
    }
  },

  // Carrito
  obtenerCarritoLocal() {
    const carrito = localStorage.getItem(CARRITO_KEY);
    if (!carrito) return [];
    try {
      const parsed = JSON.parse(carrito);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      localStorage.setItem(CARRITO_KEY, JSON.stringify([]));
      return [];
    }
  },

  guardarCarritoLocal(items) {
    const normalizados = Array.isArray(items)
      ? items.map((item) => ({
          ...this.normalizarProducto(item),
          cantidad: Number(item.cantidad ?? item.cantidad_solicitada ?? 1),
          subtotal_item: Number(
            item.subtotal_item ??
              (Number(item.precio_unitario ?? item.precio ?? 0) *
                Number(item.cantidad ?? item.cantidad_solicitada ?? 1)).toFixed(2)
          ),
          stock_insuficiente: Boolean(item.stock_insuficiente)
        }))
      : [];

    localStorage.setItem(CARRITO_KEY, JSON.stringify(normalizados));

    if (typeof window.actualizarContadorCarrito === 'function') {
      window.actualizarContadorCarrito();
    }

    return normalizados;
  },

  calcularResumenLocal(items) {
    const subtotal = Number(
      items
        .reduce((acc, item) => acc + Number(item.precio ?? item.precio_unitario ?? 0) * Number(item.cantidad || 0), 0)
        .toFixed(2)
    );
    const total_unidades = items.reduce((acc, item) => acc + Number(item.cantidad || 0), 0);
    return {
      id_carrito: null,
      items,
      subtotal,
      total: subtotal,
      total_unidades
    };
  },

  obtenerCarrito() {
    return this.obtenerCarritoLocal();
  },

  calcularTotal() {
    return this.calcularResumenLocal(this.obtenerCarritoLocal()).total;
  },

  async obtenerCarritoAPI() {
    const sesion = this.obtenerSesionActual();
    if (!sesion) {
      return this.calcularResumenLocal(this.obtenerCarritoLocal());
    }

    const res = await fetch(`${API_BASE}/carrito`, {
      headers: this.getAuthHeaders()
    });
    const data = await this.parseResponse(res, 'Error al consultar el carrito');
    const items = this.guardarCarritoLocal(data.items || []);

    return {
      ...data,
      items
    };
  },

  async agregarAlCarrito(producto, cantidad = 1) {
    const sesion = this.obtenerSesionActual();
    const idProd = producto.id_producto || producto.id;
    const cant = parseInt(cantidad, 10) || 1;

    if (sesion) {
      const res = await fetch(`${API_BASE}/carrito`, {
        method: 'POST',
        headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id_producto: idProd, cantidad: cant })
      });
      const data = await this.parseResponse(res, 'No se pudo agregar al carrito');
      const items = this.guardarCarritoLocal(data.items || []);
      return { ...data, items };
    }

    // Modo visitante (sin sesión iniciada)
    const carrito = this.obtenerCarritoLocal();
    const prodNorm = this.normalizarProducto(producto);
    const existente = carrito.find((item) => (item.id_producto || item.id) === idProd);
    const nuevaCantidad = (existente ? Number(existente.cantidad) : 0) + cant;

    if (prodNorm.stock > 0 && nuevaCantidad > prodNorm.stock) {
      throw new Error(`Solo hay ${prodNorm.stock} unidades disponibles de "${prodNorm.nombre}".`);
    }

    if (existente) {
      existente.cantidad = nuevaCantidad;
    } else {
      carrito.push({ ...prodNorm, cantidad: cant });
    }

    const items = this.guardarCarritoLocal(carrito);
    return this.calcularResumenLocal(items);
  },

  async actualizarCantidad(idProducto, nuevaCantidad) {
    const sesion = this.obtenerSesionActual();
    const idProd = parseInt(idProducto, 10);
    const cant = parseInt(nuevaCantidad, 10);

    if (!Number.isInteger(cant) || cant < 1) {
      throw new Error('La cantidad debe ser al menos 1.');
    }

    if (sesion) {
      const res = await fetch(`${API_BASE}/carrito/${idProd}`, {
        method: 'PUT',
        headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ cantidad: cant })
      });
      const data = await this.parseResponse(res, 'No se pudo actualizar la cantidad');
      const items = this.guardarCarritoLocal(data.items || []);
      return { ...data, items };
    }

    const carrito = this.obtenerCarritoLocal();
    const item = carrito.find((i) => Number(i.id_producto || i.id) === idProd);
    if (!item) throw new Error('Producto no encontrado en el carrito.');
    if (item.stock > 0 && cant > item.stock) {
      throw new Error(`Solo hay ${item.stock} unidades disponibles.`);
    }
    item.cantidad = cant;
    const items = this.guardarCarritoLocal(carrito);
    return this.calcularResumenLocal(items);
  },

  async eliminarDelCarrito(idProducto) {
    const sesion = this.obtenerSesionActual();
    const idProd = parseInt(idProducto, 10);

    if (sesion) {
      const res = await fetch(`${API_BASE}/carrito/${idProd}`, {
        method: 'DELETE',
        headers: this.getAuthHeaders()
      });
      const data = await this.parseResponse(res, 'No se pudo eliminar el producto del carrito');
      const items = this.guardarCarritoLocal(data.items || []);
      return { ...data, items };
    }

    const carrito = this.obtenerCarritoLocal().filter((i) => Number(i.id_producto || i.id) !== idProd);
    const items = this.guardarCarritoLocal(carrito);
    return this.calcularResumenLocal(items);
  },

  // Checkout, pago y pedidos
  async obtenerOpcionesCheckout() {
    const res = await fetch(`${API_BASE}/checkout/opciones`, {
      headers: this.getAuthHeaders()
    });
    const data = await this.parseResponse(res, 'Error al cargar los datos de checkout');
    if (data.carrito && Array.isArray(data.carrito.items)) {
      this.guardarCarritoLocal(data.carrito.items);
    }
    return data;
  },

  async iniciarPago(datos) {
    const res = await fetch(`${API_BASE}/pagos`, {
      method: 'POST',
      headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(datos)
    });
    return await this.parseResponse(res, 'No se pudo validar el pago');
  },

  async confirmarPago(datos) {
    const res = await fetch(`${API_BASE}/pagos/confirmar`, {
      method: 'POST',
      headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(datos)
    });
    const resultado = await this.parseResponse(res, 'No se pudo confirmar el pago');

    // Vacia la cache local del carrito y actualiza el telefono en sesión si cambio
    this.guardarCarritoLocal([]);
    if (datos.telefono) {
      const sesion = this.obtenerSesionActual();
      if (sesion) {
        sesion.telefono = datos.telefono;
        localStorage.setItem(SESION_KEY, JSON.stringify(sesion));
      }
    }

    return resultado;
  },

  async crearPedido(datos) {
    const res = await fetch(`${API_BASE}/pedidos`, {
      method: 'POST',
      headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(datos)
    });
    const resultado = await this.parseResponse(res, 'No se pudo generar el pedido');
    this.guardarCarritoLocal([]);
    return resultado;
  },

  async obtenerPedidosUsuario() {
    const res = await fetch(`${API_BASE}/pedidos`, {
      headers: this.getAuthHeaders()
    });
    return await this.parseResponse(res, 'Error al consultar tus pedidos');
  },

  async obtenerDetallePedido(idPedido) {
    const res = await fetch(`${API_BASE}/pedidos/${idPedido}`, {
      headers: this.getAuthHeaders()
    });
    return await this.parseResponse(res, 'Error al consultar el detalle del pedido');
  },

  // Panel de administracion
  async obtenerFabricantes() {
    const res = await fetch(`${API_BASE}/fabricantes`);
    return await this.parseResponse(res, 'Error al cargar fabricantes');
  },

  async obtenerResumenAdmin() {
    const res = await fetch(`${API_BASE}/admin/resumen`, {
      headers: this.getAuthHeaders()
    });
    return await this.parseResponse(res, 'Error al cargar resumen administrativo');
  },

  async obtenerInventarioAdmin() {
    const res = await fetch(`${API_BASE}/admin/inventario`, {
      headers: this.getAuthHeaders()
    });
    const productos = await this.parseResponse(res, 'Error al consultar inventario');
    return productos.map((p) => this.normalizarProducto(p));
  },

  async agregarProductoAdmin(datos) {
    const res = await fetch(`${API_BASE}/admin/productos`, {
      method: 'POST',
      headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(datos)
    });
    return await this.parseResponse(res, 'Error al registrar producto');
  },

  async actualizarProductoAdmin(idProducto, datos) {
    const res = await fetch(`${API_BASE}/admin/productos/${idProducto}`, {
      method: 'PUT',
      headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(datos)
    });
    return await this.parseResponse(res, 'Error al actualizar producto');
  },

  async obtenerPedidosAdmin() {
    const res = await fetch(`${API_BASE}/admin/pedidos`, {
      headers: this.getAuthHeaders()
    });
    return await this.parseResponse(res, 'Error al consultar pedidos');
  },

  async obtenerDetallePedidoAdmin(idPedido) {
    const res = await fetch(`${API_BASE}/admin/pedidos/${idPedido}`, {
      headers: this.getAuthHeaders()
    });
    return await this.parseResponse(res, 'Error al consultar detalle del pedido');
  },

  async actualizarEstadoPedidoAdmin(idPedido, estado_pedido) {
    const res = await fetch(`${API_BASE}/admin/pedidos/${idPedido}`, {
      method: 'PUT',
      headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ estado_pedido })
    });
    return await this.parseResponse(res, 'Error al actualizar estado del pedido');
  },

  async obtenerUsuariosAdmin() {
    const res = await fetch(`${API_BASE}/admin/usuarios`, {
      headers: this.getAuthHeaders()
    });
    return await this.parseResponse(res, 'Error al consultar usuarios');
  },

  async actualizarUsuarioAdmin(idUsuario, datos) {
    const res = await fetch(`${API_BASE}/admin/usuarios/${idUsuario}`, {
      method: 'PUT',
      headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(datos)
    });
    return await this.parseResponse(res, 'Error al actualizar usuario');
  },

  // Perfil de usuario
  async obtenerPerfil() {
    const res = await fetch(`${API_BASE}/usuarios/perfil`, {
      headers: this.getAuthHeaders()
    });
    const perfil = await this.parseResponse(res, 'Error al cargar los datos de tu perfil');
    const usuarioNormalizado = this.normalizarUsuario(perfil);
    localStorage.setItem(SESION_KEY, JSON.stringify(usuarioNormalizado));
    return usuarioNormalizado;
  },

  async actualizarPerfil(datos) {
    const res = await fetch(`${API_BASE}/usuarios/perfil`, {
      method: 'PUT',
      headers: this.getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(datos)
    });
    const resultado = await this.parseResponse(res, 'No se pudo actualizar el perfil');

    if (resultado.usuario) {
      const usuarioNormalizado = this.normalizarUsuario(resultado.usuario);
      localStorage.setItem(SESION_KEY, JSON.stringify(usuarioNormalizado));
      return { ...resultado, usuario: usuarioNormalizado };
    }

    return resultado;
  },

  // Compatibilidad para scripts existentes
  obtenerUsuarioActual() { return this.obtenerSesionActual(); },
  getSession() { return this.obtenerSesionActual(); },
  logout() { return this.cerrarSesion(); },
  getCart() { return this.obtenerCarrito(); },
  getCarrito() { return this.obtenerCarrito(); },
  addToCart(prod, cant) { return this.agregarAlCarrito(prod, cant); },
  getCategorias() { return this.obtenerCategorias(); },
  getVehiculos() { return this.obtenerVehiculos(); },
  getProductos(f) { return this.obtenerProductos(f); },
  getProductoById(id) { return this.obtenerProductoPorId(id); },
  registrar(d) { return this.registrarUsuario(d); },
  login(c, p) { return this.iniciarSesion(c, p); }
};

window.VertexDB = VertexDB;