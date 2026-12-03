const express = require('express');
const cors = require('cors');
const path = require('path');
const db = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Evitar que archivos sensibles del backend se descarguen vía HTTP
app.use((req, res, next) => {
  const ruta = req.path.toLowerCase();
  if (
    ruta.endsWith('.db') ||
    ruta === '/server.js' ||
    ruta === '/database.js' ||
    ruta === '/package.json' ||
    ruta === '/package-lock.json'
  ) {
    return res.status(403).json({ error: 'Acceso denegado.' });
  }
  next();
});

app.use(express.static(path.join(__dirname)));

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row);
    });
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

// Middleware de Autenticacion
async function requerirUsuario(req, res, next) {
  try {
    const rawId = req.headers['x-usuario-id'] || req.query.id_usuario || req.body?.id_usuario;
    const idUsuario = parseInt(rawId, 10);

    if (!idUsuario || Number.isNaN(idUsuario)) {
      return res.status(401).json({ error: 'Debes iniciar sesión para realizar esta acción.' });
    }

    const usuario = await dbGet(
      `SELECT u.id_usuario, u.nombre_completo, u.correo, COALESCE(u.activo, 1) AS activo,
              a.rol_permiso, c.telefono
       FROM USUARIO u
       LEFT JOIN ADMINISTRADOR a ON u.id_usuario = a.id_usuario
       LEFT JOIN CLIENTE c ON u.id_usuario = c.id_usuario
       WHERE u.id_usuario = ?`,
      [idUsuario]
    );

    if (!usuario) {
      return res.status(401).json({ error: 'Sesión no válida. Inicia sesión nuevamente.' });
    }

    if (usuario.activo === 0) {
      return res.status(403).json({ error: 'Tu cuenta está desactivada. Contacta al administrador.' });
    }

    req.usuario = {
      ...usuario,
      rol: usuario.rol_permiso ? 'admin' : 'cliente'
    };
    next();
  } catch (err) {
    res.status(500).json({ error: 'Error al validar la sesión.' });
  }
}

async function asegurarCarritoUsuario(idUsuario) {
  // Garantiza fila en CLIENTE para cumplir FK incluso si un admin prueba el carrito
  await dbRun('INSERT OR IGNORE INTO CLIENTE (id_usuario, telefono) VALUES (?, ?)', [idUsuario, '']);

  let carrito = await dbGet(
    'SELECT id_carrito FROM CARRITO WHERE id_usuario = ? ORDER BY id_carrito DESC LIMIT 1',
    [idUsuario]
  );

  if (!carrito) {
    const nuevo = await dbRun('INSERT INTO CARRITO (id_usuario) VALUES (?)', [idUsuario]);
    return nuevo.lastID;
  }

  return carrito.id_carrito;
}

async function consultarEstadoCarrito(idCarrito) {
  const filas = await dbAll(
    `SELECT dc.id_producto, dc.cantidad_solicitada,
            p.nombre_producto, p.descripcion, p.precio_unitario, p.stock, p.imagen, p.numero_parte,
            p.id_categoria, c.nombre_categoria,
            p.id_marca_producto, m.nombre_fabricante
     FROM DETALLE_CARRITO dc
     INNER JOIN PRODUCTO p ON dc.id_producto = p.id_producto
     INNER JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
     INNER JOIN MARCA_PRODUCTO m ON p.id_marca_producto = m.id_marca_producto
     WHERE dc.id_carrito = ?
     ORDER BY dc.id_producto ASC`,
    [idCarrito]
  );

  let subtotal = 0;
  let totalUnidades = 0;

  const items = filas.map((item) => {
    const precio = Number(item.precio_unitario);
    const cantidad = Number(item.cantidad_solicitada);
    const subtotalItem = Number((precio * cantidad).toFixed(2));
    subtotal += subtotalItem;
    totalUnidades += cantidad;

    return {
      ...item,
      id: item.id_producto,
      nombre: item.nombre_producto,
      precio,
      cantidad,
      categoria: item.nombre_categoria,
      marca: item.nombre_fabricante,
      imagen: item.imagen || 'img/pieza.jpg',
      subtotal_item: subtotalItem,
      stock_insuficiente: cantidad > Number(item.stock)
    };
  });

  subtotal = Number(subtotal.toFixed(2));

  return {
    id_carrito: idCarrito,
    items,
    subtotal,
    total: subtotal,
    total_unidades: totalUnidades
  };
}

// Usuarios y autenticacion

// POST /api/usuarios - Registrar nuevo usuario
app.post('/api/usuarios', async (req, res) => {
  const { nombre_completo, correo, contrasena, telefono } = req.body;

  if (!nombre_completo || !correo || !contrasena) {
    return res.status(400).json({ error: 'Todos los campos obligatorios deben completarse.' });
  }

  try {
    const correoLimpio = correo.trim().toLowerCase();
    const resultado = await dbRun(
      'INSERT INTO USUARIO (nombre_completo, correo, contrasena, activo) VALUES (?, ?, ?, 1)',
      [nombre_completo.trim(), correoLimpio, contrasena]
    );

    const nuevoId = resultado.lastID;
    await dbRun('INSERT INTO CLIENTE (id_usuario, telefono) VALUES (?, ?)', [nuevoId, telefono || '0000000000']);
    await dbRun('INSERT INTO CARRITO (id_usuario) VALUES (?)', [nuevoId]);

    res.status(201).json({
      mensaje: 'Usuario registrado exitosamente.',
      usuario: {
        id_usuario: nuevoId,
        nombre_completo: nombre_completo.trim(),
        correo: correoLimpio,
        telefono: telefono || '0000000000',
        rol: 'cliente'
      }
    });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'El correo electrónico ya está registrado.' });
    }
    res.status(500).json({ error: 'Error al registrar el usuario.' });
  }
});

// POST /api/auth/login - Iniciar sesion
app.post('/api/auth/login', async (req, res) => {
  const { correo, contrasena } = req.body;

  if (!correo || !contrasena) {
    return res.status(400).json({ error: 'Ingresa tu correo y contraseña.' });
  }

  try {
    const row = await dbGet(
      `SELECT u.id_usuario, u.nombre_completo, u.correo, COALESCE(u.activo, 1) AS activo,
              a.rol_permiso, c.telefono
       FROM USUARIO u
       LEFT JOIN ADMINISTRADOR a ON u.id_usuario = a.id_usuario
       LEFT JOIN CLIENTE c ON u.id_usuario = c.id_usuario
       WHERE LOWER(u.correo) = LOWER(?) AND u.contrasena = ?`,
      [correo.trim(), contrasena]
    );

    if (!row) {
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    }

    if (row.activo === 0) {
      return res.status(403).json({ error: 'Tu cuenta ha sido desactivada. Contacta al administrador.' });
    }

    res.json({
      mensaje: 'Inicio de sesión exitoso.',
      usuario: {
        id_usuario: row.id_usuario,
        nombre_completo: row.nombre_completo,
        correo: row.correo,
        telefono: row.telefono || '',
        rol: row.rol_permiso ? 'admin' : 'cliente',
        rol_permiso: row.rol_permiso || null
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Error interno al autenticar.' });
  }
});

// Catalogo, categorias y vehiculos

// GET /api/categorias - Consultar categorias
app.get('/api/categorias', async (req, res) => {
  try {
    const rows = await dbAll('SELECT * FROM CATEGORIA ORDER BY id_categoria ASC');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar las categorías.' });
  }
});

// GET /api/vehiculos - Consultar marcas, modelos, años y motores
app.get('/api/vehiculos', async (req, res) => {
  try {
    const rows = await dbAll(`
      SELECT v.id_vehiculo, ma.id_marca_auto, ma.nombre_marca,
             mo.id_modelo_auto, mo.nombre_modelo,
             v.anio_fabricacion, v.motor
      FROM VEHICULO v
      INNER JOIN MODELO_AUTO mo ON v.id_modelo_auto = mo.id_modelo_auto
      INNER JOIN MARCA_AUTO ma ON mo.id_marca_auto = ma.id_marca_auto
      WHERE ma.estatus = 1
      ORDER BY ma.nombre_marca ASC, mo.nombre_modelo ASC, v.anio_fabricacion DESC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar vehículos.' });
  }
});

// GET /api/productos - Consultar catalogo y filtrar por busqueda, categoria o vehiculo
app.get('/api/productos', async (req, res) => {
  const { buscar, categoria, marca, modelo, anio, motor } = req.query;

  let sql = `
    SELECT DISTINCT p.id_producto, p.nombre_producto, p.descripcion,
           p.precio_unitario, p.stock, p.imagen, p.numero_parte,
           p.id_categoria, c.nombre_categoria,
           p.id_marca_producto, m.nombre_fabricante
    FROM PRODUCTO p
    INNER JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
    INNER JOIN MARCA_PRODUCTO m ON p.id_marca_producto = m.id_marca_producto
    LEFT JOIN COMPATIBILIDAD_VEHICULO cv ON p.id_producto = cv.id_producto
    LEFT JOIN VEHICULO v ON cv.id_vehiculo = v.id_vehiculo
    LEFT JOIN MODELO_AUTO mo ON v.id_modelo_auto = mo.id_modelo_auto
    LEFT JOIN MARCA_AUTO ma ON mo.id_marca_auto = ma.id_marca_auto
    WHERE 1 = 1
  `;
  const params = [];

  if (buscar && buscar.trim() !== '') {
    sql += ' AND (p.nombre_producto LIKE ? OR p.descripcion LIKE ? OR c.nombre_categoria LIKE ? OR m.nombre_fabricante LIKE ? OR IFNULL(p.numero_parte, \'\') LIKE ?)';
    const termino = `%${buscar.trim()}%`;
    params.push(termino, termino, termino, termino, termino);
  }

  if (categoria && categoria !== 'todas') {
    sql += ' AND p.id_categoria = ?';
    params.push(categoria);
  }

  if (marca && marca.trim() !== '') {
    sql += ' AND ma.nombre_marca = ?';
    params.push(marca.trim());
  }

  if (modelo && modelo.trim() !== '') {
    sql += ' AND mo.nombre_modelo = ?';
    params.push(modelo.trim());
  }

  if (anio && anio.trim() !== '') {
    sql += ' AND CAST(v.anio_fabricacion AS TEXT) = ?';
    params.push(String(anio).trim());
  }

  if (motor && motor.trim() !== '') {
    sql += ' AND v.motor = ?';
    params.push(motor.trim());
  }

  sql += ' ORDER BY p.id_producto ASC';

  try {
    const rows = await dbAll(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener el catálogo de productos.' });
  }
});

// GET /api/productos/:id - Consultar detalle completo de un producto y sus autos compatibles
app.get('/api/productos/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const producto = await dbGet(
      `SELECT p.id_producto, p.nombre_producto, p.descripcion,
              p.precio_unitario, p.stock, p.imagen, p.numero_parte,
              p.id_categoria, c.nombre_categoria,
              p.id_marca_producto, m.nombre_fabricante
       FROM PRODUCTO p
       INNER JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
       INNER JOIN MARCA_PRODUCTO m ON p.id_marca_producto = m.id_marca_producto
       WHERE p.id_producto = ?`,
      [id]
    );

    if (!producto) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }

    const compatibilidades = await dbAll(
      `SELECT v.id_vehiculo, ma.nombre_marca, mo.nombre_modelo,
              v.anio_fabricacion, v.motor, cv.comentario
       FROM COMPATIBILIDAD_VEHICULO cv
       INNER JOIN VEHICULO v ON cv.id_vehiculo = v.id_vehiculo
       INNER JOIN MODELO_AUTO mo ON v.id_modelo_auto = mo.id_modelo_auto
       INNER JOIN MARCA_AUTO ma ON mo.id_marca_auto = ma.id_marca_auto
       WHERE cv.id_producto = ?`,
      [id]
    );

    producto.compatibilidades = compatibilidades || [];
    res.json(producto);
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar el producto.' });
  }
});

// Carrito de compras (API REST)

// GET /api/carrito - Consultar carrito del usuario autenticado
app.get('/api/carrito', requerirUsuario, async (req, res) => {
  try {
    const idCarrito = await asegurarCarritoUsuario(req.usuario.id_usuario);
    const estadoCarrito = await consultarEstadoCarrito(idCarrito);
    res.json(estadoCarrito);
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar el carrito.' });
  }
});

// POST /api/carrito - Agregar producto al carrito validando stock
app.post('/api/carrito', requerirUsuario, async (req, res) => {
  try {
    const idProducto = parseInt(req.body.id_producto, 10);
    const cantidad = parseInt(req.body.cantidad ?? 1, 10);

    if (!idProducto || Number.isNaN(idProducto)) {
      return res.status(400).json({ error: 'Debes indicar un producto válido.' });
    }

    if (!Number.isInteger(cantidad) || cantidad < 1) {
      return res.status(400).json({ error: 'La cantidad debe ser un número entero mayor a 0.' });
    }

    const producto = await dbGet(
      'SELECT id_producto, nombre_producto, stock FROM PRODUCTO WHERE id_producto = ?',
      [idProducto]
    );

    if (!producto) {
      return res.status(404).json({ error: 'El producto seleccionado no existe.' });
    }

    if (producto.stock <= 0) {
      return res.status(400).json({ error: `"${producto.nombre_producto}" está agotado.` });
    }

    const idCarrito = await asegurarCarritoUsuario(req.usuario.id_usuario);
    const existente = await dbGet(
      'SELECT cantidad_solicitada FROM DETALLE_CARRITO WHERE id_carrito = ? AND id_producto = ?',
      [idCarrito, idProducto]
    );

    const nuevaCantidad = (existente ? Number(existente.cantidad_solicitada) : 0) + cantidad;

    if (nuevaCantidad > Number(producto.stock)) {
      return res.status(400).json({
        error: `Stock insuficiente. Solo hay ${producto.stock} unidades disponibles de "${producto.nombre_producto}".`,
        stock_disponible: producto.stock
      });
    }

    if (existente) {
      await dbRun(
        'UPDATE DETALLE_CARRITO SET cantidad_solicitada = ? WHERE id_carrito = ? AND id_producto = ?',
        [nuevaCantidad, idCarrito, idProducto]
      );
    } else {
      await dbRun(
        'INSERT INTO DETALLE_CARRITO (id_carrito, id_producto, cantidad_solicitada) VALUES (?, ?, ?)',
        [idCarrito, idProducto, nuevaCantidad]
      );
    }

    const estadoCarrito = await consultarEstadoCarrito(idCarrito);
    res.status(201).json({
      mensaje: 'Producto agregado al carrito.',
      ...estadoCarrito
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al agregar el producto al carrito.' });
  }
});

// PUT /api/carrito/:id - Actualizar cantidad de un producto en el carrito
app.put('/api/carrito/:id', requerirUsuario, async (req, res) => {
  try {
    const idProducto = parseInt(req.params.id, 10);
    const cantidad = parseInt(req.body.cantidad, 10);

    if (!idProducto || Number.isNaN(idProducto)) {
      return res.status(400).json({ error: 'ID de producto inválido.' });
    }

    if (!Number.isInteger(cantidad) || cantidad < 1) {
      return res.status(400).json({ error: 'La cantidad debe ser al menos 1.' });
    }

    const producto = await dbGet(
      'SELECT id_producto, nombre_producto, stock FROM PRODUCTO WHERE id_producto = ?',
      [idProducto]
    );

    if (!producto) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }

    if (cantidad > Number(producto.stock)) {
      return res.status(400).json({
        error: `Solo hay ${producto.stock} unidades disponibles de "${producto.nombre_producto}".`,
        stock_disponible: producto.stock
      });
    }

    const idCarrito = await asegurarCarritoUsuario(req.usuario.id_usuario);
    const resultado = await dbRun(
      'UPDATE DETALLE_CARRITO SET cantidad_solicitada = ? WHERE id_carrito = ? AND id_producto = ?',
      [cantidad, idCarrito, idProducto]
    );

    if (resultado.changes === 0) {
      return res.status(404).json({ error: 'El producto no está en tu carrito.' });
    }

    const estadoCarrito = await consultarEstadoCarrito(idCarrito);
    res.json({
      mensaje: 'Cantidad actualizada.',
      ...estadoCarrito
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar la cantidad del carrito.' });
  }
});

// DELETE /api/carrito/:id - Eliminar producto del carrito
app.delete('/api/carrito/:id', requerirUsuario, async (req, res) => {
  try {
    const idProducto = parseInt(req.params.id, 10);

    if (!idProducto || Number.isNaN(idProducto)) {
      return res.status(400).json({ error: 'ID de producto inválido.' });
    }

    const idCarrito = await asegurarCarritoUsuario(req.usuario.id_usuario);
    const resultado = await dbRun(
      'DELETE FROM DETALLE_CARRITO WHERE id_carrito = ? AND id_producto = ?',
      [idCarrito, idProducto]
    );

    if (resultado.changes === 0) {
      return res.status(404).json({ error: 'El producto no se encontró en tu carrito.' });
    }

    const estadoCarrito = await consultarEstadoCarrito(idCarrito);
    res.json({
      mensaje: 'Producto eliminado del carrito.',
      ...estadoCarrito
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar el producto del carrito.' });
  }
});

// Funciones auxiliares de checkout, pagos y pedidos
async function obtenerMetodoPagoPayPal() {
  let metodo = await dbGet(
    "SELECT id_metodo_pago, nombre FROM METODO_PAGO WHERE LOWER(nombre) = 'paypal' AND activo = 1 LIMIT 1"
  );
  if (!metodo) {
    const insertado = await dbRun("INSERT INTO METODO_PAGO (nombre, activo) VALUES ('PayPal', 1)");
    metodo = { id_metodo_pago: insertado.lastID, nombre: 'PayPal' };
  }
  return metodo;
}

async function prepararResumenCompra(idUsuario, idMetodoEnvio) {
  const idCarrito = await asegurarCarritoUsuario(idUsuario);
  const carrito = await consultarEstadoCarrito(idCarrito);

  if (!carrito.items || carrito.items.length === 0) {
    const err = new Error('Tu carrito está vacío.');
    err.status = 400;
    throw err;
  }

  for (const item of carrito.items) {
    if (Number(item.stock) <= 0 || Number(item.cantidad) > Number(item.stock)) {
      const err = new Error(
        `Stock insuficiente para "${item.nombre}". Disponibles: ${item.stock}, solicitados: ${item.cantidad}.`
      );
      err.status = 400;
      throw err;
    }
  }

  let envio;
  if (idMetodoEnvio) {
    envio = await dbGet(
      'SELECT id_metodo_envio, nombre, costo_adicional FROM METODO_ENVIO WHERE id_metodo_envio = ? AND activo = 1',
      [idMetodoEnvio]
    );
  } else {
    envio = await dbGet(
      'SELECT id_metodo_envio, nombre, costo_adicional FROM METODO_ENVIO WHERE activo = 1 ORDER BY id_metodo_envio ASC LIMIT 1'
    );
  }

  if (!envio) {
    const err = new Error('Selecciona un método de envío válido.');
    err.status = 400;
    throw err;
  }

  const metodoPago = await obtenerMetodoPagoPayPal();
  const subtotal = Number(carrito.subtotal);
  const costoEnvio = Number(envio.costo_adicional);
  const total = Number((subtotal + costoEnvio).toFixed(2));

  return {
    idCarrito,
    items: carrito.items,
    totalUnidades: carrito.total_unidades,
    envio,
    metodoPago,
    subtotal,
    costoEnvio,
    total
  };
}

async function obtenerPedidoCompletoPorId(idPedido) {
  const pedido = await dbGet(
    `SELECT p.id_pedido, p.id_usuario, p.fecha_pedido, p.total_pagado,
            p.estado_pedido, p.referencia_pago, p.estado_pago,
            u.nombre_completo AS nombre_cliente, u.correo AS correo_cliente,
            IFNULL(cl.telefono, '') AS telefono_cliente,
            d.id_direccion, d.calle, d.ciudad, d.codigo_postal,
            me.id_metodo_envio, me.nombre AS metodo_envio, me.costo_adicional AS costo_envio,
            mp.id_metodo_pago, mp.nombre AS metodo_pago
     FROM PEDIDO p
     INNER JOIN USUARIO u ON p.id_usuario = u.id_usuario
     LEFT JOIN CLIENTE cl ON p.id_usuario = cl.id_usuario
     INNER JOIN DIRECCION d ON p.id_direccion = d.id_direccion
     INNER JOIN METODO_ENVIO me ON p.id_metodo_envio = me.id_metodo_envio
     INNER JOIN METODO_PAGO mp ON p.id_metodo_pago = mp.id_metodo_pago
     WHERE p.id_pedido = ?`,
    [idPedido]
  );

  if (!pedido) return null;

  const articulos = await dbAll(
    `SELECT dp.id_producto, dp.cantidad, dp.precio_historico,
            pr.nombre_producto, pr.imagen, pr.numero_parte
     FROM DETALLE_PEDIDO dp
     INNER JOIN PRODUCTO pr ON dp.id_producto = pr.id_producto
     WHERE dp.id_pedido = ?`,
    [idPedido]
  );

  return {
    ...pedido,
    total: Number(pedido.total_pagado),
    costo_envio: Number(pedido.costo_envio),
    fecha: pedido.fecha_pedido,
    estado: pedido.estado_pedido,
    articulos: articulos.map((a) => ({
      id_producto: a.id_producto,
      nombre: a.nombre_producto,
      cantidad: Number(a.cantidad),
      precio: Number(a.precio_historico),
      subtotal: Number((Number(a.precio_historico) * Number(a.cantidad)).toFixed(2)),
      imagen: a.imagen || 'img/pieza.jpg',
      numero_parte: a.numero_parte || null
    }))
  };
}

async function crearPedidoDesdeCarrito(idUsuario, datos = {}) {
  const {
    id_metodo_envio,
    id_direccion,
    direccion,
    telefono,
    referencia_pago,
    estado_pago = 'Pagado'
  } = datos;

  const resumen = await prepararResumenCompra(idUsuario, id_metodo_envio);

  let direccionFinalId = null;
  if (id_direccion) {
    const dirExistente = await dbGet(
      'SELECT id_direccion FROM DIRECCION WHERE id_direccion = ? AND id_usuario = ?',
      [id_direccion, idUsuario]
    );
    if (!dirExistente) {
      const err = new Error('La dirección seleccionada no es válida.');
      err.status = 400;
      throw err;
    }
    direccionFinalId = dirExistente.id_direccion;
  } else {
    const calle = direccion?.calle?.trim();
    const ciudad = direccion?.ciudad?.trim();
    const codigo_postal = direccion?.codigo_postal?.trim();

    if (!calle || !ciudad || !codigo_postal) {
      const err = new Error('Completa la calle, ciudad y código postal para la entrega.');
      err.status = 400;
      throw err;
    }
  }

  let enTransaccion = false;
  try {
    await dbRun('BEGIN TRANSACTION');
    enTransaccion = true;

    if (telefono && String(telefono).trim() !== '') {
      await dbRun('UPDATE CLIENTE SET telefono = ? WHERE id_usuario = ?', [
        String(telefono).trim(),
        idUsuario
      ]);
    }

    if (!direccionFinalId) {
      const nuevaDir = await dbRun(
        'INSERT INTO DIRECCION (id_usuario, codigo_postal, ciudad, calle) VALUES (?, ?, ?, ?)',
        [
          idUsuario,
          direccion.codigo_postal.trim(),
          direccion.ciudad.trim(),
          direccion.calle.trim()
        ]
      );
      direccionFinalId = nuevaDir.lastID;
    }

    const pedidoInsertado = await dbRun(
      `INSERT INTO PEDIDO (
        id_usuario, id_metodo_pago, id_metodo_envio, id_direccion,
        total_pagado, estado_pedido, referencia_pago, estado_pago
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        idUsuario,
        resumen.metodoPago.id_metodo_pago,
        resumen.envio.id_metodo_envio,
        direccionFinalId,
        resumen.total,
        'Procesado',
        referencia_pago || `VTX-${Date.now()}`,
        estado_pago
      ]
    );

    const idPedido = pedidoInsertado.lastID;

    for (const item of resumen.items) {
      const descuento = await dbRun(
        'UPDATE PRODUCTO SET stock = stock - ? WHERE id_producto = ? AND stock >= ?',
        [item.cantidad, item.id_producto, item.cantidad]
      );

      if (descuento.changes === 0) {
        const err = new Error(`Stock insuficiente al confirmar "${item.nombre}".`);
        err.status = 400;
        throw err;
      }

      await dbRun(
        `INSERT INTO DETALLE_PEDIDO (id_pedido, id_producto, cantidad, precio_historico)
         VALUES (?, ?, ?, ?)`,
        [idPedido, item.id_producto, item.cantidad, item.precio]
      );
    }

    await dbRun('DELETE FROM DETALLE_CARRITO WHERE id_carrito = ?', [resumen.idCarrito]);

    await dbRun('COMMIT');
    enTransaccion = false;

    return await obtenerPedidoCompletoPorId(idPedido);
  } catch (err) {
    if (enTransaccion) {
      try {
        await dbRun('ROLLBACK');
      } catch (rollbackErr) {
        console.error('Error al hacer ROLLBACK:', rollbackErr.message);
      }
    }
    throw err;
  }
}

// Checkout, pago, pedidos (API REST)

// GET /api/checkout/opciones - Metodos de envio, metodos de pago y direcciones guardadas
app.get('/api/checkout/opciones', requerirUsuario, async (req, res) => {
  try {
    const idCarrito = await asegurarCarritoUsuario(req.usuario.id_usuario);
    const [carrito, metodosEnvio, metodosPago, direcciones] = await Promise.all([
      consultarEstadoCarrito(idCarrito),
      dbAll('SELECT id_metodo_envio, nombre, costo_adicional FROM METODO_ENVIO WHERE activo = 1 ORDER BY id_metodo_envio ASC'),
      dbAll('SELECT id_metodo_pago, nombre FROM METODO_PAGO WHERE activo = 1 ORDER BY id_metodo_pago ASC'),
      dbAll('SELECT id_direccion, calle, ciudad, codigo_postal FROM DIRECCION WHERE id_usuario = ? ORDER BY id_direccion DESC', [
        req.usuario.id_usuario
      ])
    ]);

    res.json({
      usuario: {
        id_usuario: req.usuario.id_usuario,
        nombre_completo: req.usuario.nombre_completo,
        correo: req.usuario.correo,
        telefono: req.usuario.telefono || ''
      },
      carrito,
      metodos_envio: metodosEnvio,
      metodos_pago: metodosPago,
      direcciones
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al cargar las opciones de checkout.' });
  }
});

// POST /api/pagos - Validar inventario y calcular monto exacto antes de abrir PayPal
app.post('/api/pagos', requerirUsuario, async (req, res) => {
  try {
    const { id_metodo_envio, id_direccion, direccion } = req.body;

    if (!id_direccion) {
      const calle = direccion?.calle?.trim();
      const ciudad = direccion?.ciudad?.trim();
      const codigo_postal = direccion?.codigo_postal?.trim();
      if (!calle || !ciudad || !codigo_postal) {
        return res.status(400).json({ error: 'Completa la dirección de entrega antes de pagar.' });
      }
    }

    const resumen = await prepararResumenCompra(req.usuario.id_usuario, id_metodo_envio);

    res.json({
      mensaje: 'Pago validado y listo para procesar en PayPal.',
      moneda: 'MXN',
      subtotal: resumen.subtotal,
      costo_envio: resumen.costoEnvio,
      total: resumen.total,
      metodo_envio: resumen.envio,
      metodo_pago: resumen.metodoPago,
      descripcion_paypal: `Compra Vertex Collision (${resumen.totalUnidades} artículo${resumen.totalUnidades === 1 ? '' : 's'})`
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Error al iniciar el pago.' });
  }
});

// POST /api/pagos/confirmar - Confirmar captura de PayPal, generar pedido y descontar stock
app.post('/api/pagos/confirmar', requerirUsuario, async (req, res) => {
  try {
    const {
      paypal_order_id,
      estado_pago,
      id_metodo_envio,
      id_direccion,
      direccion,
      telefono
    } = req.body;

    if (!paypal_order_id) {
      return res.status(400).json({ error: 'Falta el identificador de confirmación de PayPal.' });
    }

    const pedido = await crearPedidoDesdeCarrito(req.usuario.id_usuario, {
      id_metodo_envio,
      id_direccion,
      direccion,
      telefono,
      referencia_pago: paypal_order_id,
      estado_pago: estado_pago || 'Pagado'
    });

    res.status(201).json({
      mensaje: 'Pago confirmado y pedido registrado exitosamente.',
      pedido
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Error al confirmar el pago.' });
  }
});

// POST /api/pedidos - Generar pedido
app.post('/api/pedidos', requerirUsuario, async (req, res) => {
  try {
    const pedido = await crearPedidoDesdeCarrito(req.usuario.id_usuario, req.body);
    res.status(201).json({
      mensaje: 'Pedido generado exitosamente.',
      pedido
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Error al generar el pedido.' });
  }
});

// GET /api/pedidos - Consultar historial de pedidos del usuario autenticado
app.get('/api/pedidos', requerirUsuario, async (req, res) => {
  try {
    const filas = await dbAll(
      'SELECT id_pedido FROM PEDIDO WHERE id_usuario = ? ORDER BY fecha_pedido DESC, id_pedido DESC',
      [req.usuario.id_usuario]
    );

    const pedidos = await Promise.all(filas.map((f) => obtenerPedidoCompletoPorId(f.id_pedido)));
    res.json(pedidos.filter(Boolean));
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar tus pedidos.' });
  }
});

// GET /api/pedidos/:id - Consultar detalle de un pedido específico
app.get('/api/pedidos/:id', requerirUsuario, async (req, res) => {
  try {
    const idPedido = parseInt(req.params.id, 10);
    if (!idPedido || Number.isNaN(idPedido)) {
      return res.status(400).json({ error: 'ID de pedido inválido.' });
    }

    const pedido = await obtenerPedidoCompletoPorId(idPedido);
    if (!pedido) {
      return res.status(404).json({ error: 'Pedido no encontrado.' });
    }

    if (pedido.id_usuario !== req.usuario.id_usuario && req.usuario.rol !== 'admin') {
      return res.status(403).json({ error: 'No tienes permiso para consultar este pedido.' });
    }

    res.json(pedido);
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar el detalle del pedido.' });
  }
});

// Middleware de administrador
function requerirAdmin(req, res, next) {
  if (!req.usuario || req.usuario.rol !== 'admin') {
    return res.status(403).json({ error: 'Acceso restringido solo para administradores.' });
  }
  next();
}

// GET /api/fabricantes - Catálogo de fabricantes (marcas de producto)
app.get('/api/fabricantes', async (req, res) => {
  try {
    const rows = await dbAll('SELECT * FROM MARCA_PRODUCTO ORDER BY nombre_fabricante ASC');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar fabricantes.' });
  }
});

// Panel de administracion (API REST)

// GET /api/admin/resumen - Indicadores generales del dashboard
app.get('/api/admin/resumen', requerirUsuario, requerirAdmin, async (req, res) => {
  try {
    const [prodStats, pedStats, usrStats] = await Promise.all([
      dbGet(`
        SELECT COUNT(*) AS total_productos,
               SUM(CASE WHEN stock <= 5 THEN 1 ELSE 0 END) AS stock_bajo,
               COALESCE(SUM(stock), 0) AS total_existencias
        FROM PRODUCTO
      `),
      dbGet(`
        SELECT COUNT(*) AS total_pedidos,
               COALESCE(SUM(CASE WHEN estado_pedido != 'Cancelado' THEN total_pagado ELSE 0 END), 0) AS ingresos_totales
        FROM PEDIDO
      `),
      dbGet(`
        SELECT COUNT(*) AS total_usuarios,
               SUM(CASE WHEN COALESCE(activo, 1) = 1 THEN 1 ELSE 0 END) AS usuarios_activos
        FROM USUARIO
      `)
    ]);

    res.json({
      total_productos: Number(prodStats?.total_productos || 0),
      stock_bajo: Number(prodStats?.stock_bajo || 0),
      total_existencias: Number(prodStats?.total_existencias || 0),
      total_pedidos: Number(pedStats?.total_pedidos || 0),
      ingresos_totales: Number(pedStats?.ingresos_totales || 0),
      total_usuarios: Number(usrStats?.total_usuarios || 0),
      usuarios_activos: Number(usrStats?.usuarios_activos || 0)
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar el resumen administrativo.' });
  }
});

// GET /api/admin/inventario - Consultar productos y existencias
app.get('/api/admin/inventario', requerirUsuario, requerirAdmin, async (req, res) => {
  try {
    const rows = await dbAll(`
      SELECT p.id_producto, p.nombre_producto, p.descripcion,
             p.precio_unitario, p.stock, p.imagen, p.numero_parte,
             p.id_categoria, c.nombre_categoria,
             p.id_marca_producto, m.nombre_fabricante
      FROM PRODUCTO p
      INNER JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
      INNER JOIN MARCA_PRODUCTO m ON p.id_marca_producto = m.id_marca_producto
      ORDER BY p.id_producto ASC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar el inventario.' });
  }
});

// POST /api/admin/productos - Registrar nuevo producto
app.post('/api/admin/productos', requerirUsuario, requerirAdmin, async (req, res) => {
  try {
    const {
      nombre_producto,
      descripcion,
      precio_unitario,
      stock,
      id_categoria,
      id_marca_producto,
      numero_parte,
      imagen
    } = req.body;

    const precio = Number(precio_unitario);
    const existencias = parseInt(stock, 10);
    const idCat = parseInt(id_categoria, 10);
    const idMarca = parseInt(id_marca_producto, 10);

    if (!nombre_producto || !nombre_producto.trim()) {
      return res.status(400).json({ error: 'El nombre del producto es obligatorio.' });
    }
    if (!Number.isFinite(precio) || precio < 0) {
      return res.status(400).json({ error: 'El precio debe ser un número válido mayor o igual a 0.' });
    }
    if (!Number.isInteger(existencias) || existencias < 0) {
      return res.status(400).json({ error: 'El stock debe ser un número entero mayor o igual a 0.' });
    }
    if (!idCat || !idMarca) {
      return res.status(400).json({ error: 'Selecciona una categoría y un fabricante válidos.' });
    }

    const imagenFinal = imagen && imagen.trim() ? imagen.trim() : 'img/pieza.jpg';

    const resultado = await dbRun(
      `INSERT INTO PRODUCTO (
        id_categoria, id_marca_producto, nombre_producto, descripcion,
        precio_unitario, stock, imagen, numero_parte
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        idCat,
        idMarca,
        nombre_producto.trim(),
        descripcion ? descripcion.trim() : '',
        precio,
        existencias,
        imagenFinal,
        numero_parte ? numero_parte.trim() : null
      ]
    );

    const idNuevo = resultado.lastID;

    // Genera un SKU automático si el administrador deja el campo vacío
    if (!numero_parte || !numero_parte.trim()) {
      const skuAuto = `VTX-COL-${String(idNuevo).padStart(3, '0')}`;
      await dbRun('UPDATE PRODUCTO SET numero_parte = ? WHERE id_producto = ?', [skuAuto, idNuevo]);
    }

    const creado = await dbGet(
      `SELECT p.*, c.nombre_categoria, m.nombre_fabricante
       FROM PRODUCTO p
       INNER JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
       INNER JOIN MARCA_PRODUCTO m ON p.id_marca_producto = m.id_marca_producto
       WHERE p.id_producto = ?`,
      [idNuevo]
    );

    res.status(201).json({
      mensaje: 'Producto registrado correctamente.',
      producto: creado
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al registrar el producto.' });
  }
});

// PUT /api/admin/productos/:id - Actualizar producto completo o solo stock
app.put('/api/admin/productos/:id', requerirUsuario, requerirAdmin, async (req, res) => {
  try {
    const idProducto = parseInt(req.params.id, 10);
    if (!idProducto || Number.isNaN(idProducto)) {
      return res.status(400).json({ error: 'ID de producto inválido.' });
    }

    const actual = await dbGet('SELECT * FROM PRODUCTO WHERE id_producto = ?', [idProducto]);
    if (!actual) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }

    // Actualizacion rapida unicamente de stock
    if (req.body.solo_stock) {
      const nuevoStock = parseInt(req.body.stock, 10);
      if (!Number.isInteger(nuevoStock) || nuevoStock < 0) {
        return res.status(400).json({ error: 'El stock debe ser un entero mayor o igual a 0.' });
      }
      await dbRun('UPDATE PRODUCTO SET stock = ? WHERE id_producto = ?', [nuevoStock, idProducto]);
      return res.json({ mensaje: 'Stock actualizado correctamente.', id_producto: idProducto, stock: nuevoStock });
    }

    const nombreFinal = (req.body.nombre_producto ?? actual.nombre_producto).trim();
    const descripcionFinal = req.body.descripcion !== undefined ? req.body.descripcion.trim() : actual.descripcion;
    const precioFinal = Number(req.body.precio_unitario ?? actual.precio_unitario);
    const stockFinal = parseInt(req.body.stock ?? actual.stock, 10);
    const idCatFinal = parseInt(req.body.id_categoria ?? actual.id_categoria, 10);
    const idMarcaFinal = parseInt(req.body.id_marca_producto ?? actual.id_marca_producto, 10);
    const skuFinal = req.body.numero_parte !== undefined ? req.body.numero_parte.trim() : actual.numero_parte;
    const imagenFinal = req.body.imagen && req.body.imagen.trim() ? req.body.imagen.trim() : actual.imagen;

    if (!nombreFinal) {
      return res.status(400).json({ error: 'El nombre del producto es obligatorio.' });
    }
    if (!Number.isFinite(precioFinal) || precioFinal < 0) {
      return res.status(400).json({ error: 'El precio no es válido.' });
    }
    if (!Number.isInteger(stockFinal) || stockFinal < 0) {
      return res.status(400).json({ error: 'El stock debe ser un entero mayor o igual a 0.' });
    }

    await dbRun(
      `UPDATE PRODUCTO
       SET id_categoria = ?, id_marca_producto = ?, nombre_producto = ?,
           descripcion = ?, precio_unitario = ?, stock = ?, imagen = ?, numero_parte = ?
       WHERE id_producto = ?`,
      [idCatFinal, idMarcaFinal, nombreFinal, descripcionFinal, precioFinal, stockFinal, imagenFinal, skuFinal, idProducto]
    );

    const actualizado = await dbGet(
      `SELECT p.*, c.nombre_categoria, m.nombre_fabricante
       FROM PRODUCTO p
       INNER JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
       INNER JOIN MARCA_PRODUCTO m ON p.id_marca_producto = m.id_marca_producto
       WHERE p.id_producto = ?`,
      [idProducto]
    );

    res.json({
      mensaje: 'Producto actualizado correctamente.',
      producto: actualizado
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar el producto.' });
  }
});

// GET /api/admin/pedidos - Consultar todos los pedidos realizados
app.get('/api/admin/pedidos', requerirUsuario, requerirAdmin, async (req, res) => {
  try {
    const rows = await dbAll(`
      SELECT p.id_pedido, p.id_usuario, p.fecha_pedido, p.total_pagado,
             p.estado_pedido, p.referencia_pago, p.estado_pago,
             u.nombre_completo AS nombre_cliente, u.correo AS correo_cliente,
             me.nombre AS metodo_envio, mp.nombre AS metodo_pago,
             (SELECT COALESCE(SUM(cantidad), 0) FROM DETALLE_PEDIDO dp WHERE dp.id_pedido = p.id_pedido) AS total_articulos
      FROM PEDIDO p
      INNER JOIN USUARIO u ON p.id_usuario = u.id_usuario
      INNER JOIN METODO_ENVIO me ON p.id_metodo_envio = me.id_metodo_envio
      INNER JOIN METODO_PAGO mp ON p.id_metodo_pago = mp.id_metodo_pago
      ORDER BY p.fecha_pedido DESC, p.id_pedido DESC
    `);

    res.json(
      rows.map((r) => ({
        ...r,
        total: Number(r.total_pagado),
        fecha: r.fecha_pedido,
        estado: r.estado_pedido
      }))
    );
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar los pedidos.' });
  }
});

// GET /api/admin/pedidos/:id - Consultar detalle completo de un pedido
app.get('/api/admin/pedidos/:id', requerirUsuario, requerirAdmin, async (req, res) => {
  try {
    const idPedido = parseInt(req.params.id, 10);
    if (!idPedido || Number.isNaN(idPedido)) {
      return res.status(400).json({ error: 'ID de pedido inválido.' });
    }

    const pedido = await obtenerPedidoCompletoPorId(idPedido);
    if (!pedido) {
      return res.status(404).json({ error: 'Pedido no encontrado.' });
    }

    res.json(pedido);
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar el detalle del pedido.' });
  }
});

// PUT /api/admin/pedidos/:id - Actualizar estado de un pedido
app.put('/api/admin/pedidos/:id', requerirUsuario, requerirAdmin, async (req, res) => {
  try {
    const idPedido = parseInt(req.params.id, 10);
    const { estado_pedido } = req.body;
    const estadosValidos = ['Pendiente', 'Procesado', 'Enviado', 'Entregado', 'Cancelado'];

    if (!idPedido || Number.isNaN(idPedido)) {
      return res.status(400).json({ error: 'ID de pedido inválido.' });
    }

    if (!estadosValidos.includes(estado_pedido)) {
      return res.status(400).json({ error: 'Estado de pedido no válido.' });
    }

    const resultado = await dbRun(
      'UPDATE PEDIDO SET estado_pedido = ? WHERE id_pedido = ?',
      [estado_pedido, idPedido]
    );

    if (resultado.changes === 0) {
      return res.status(404).json({ error: 'Pedido no encontrado.' });
    }

    const actualizado = await obtenerPedidoCompletoPorId(idPedido);
    res.json({
      mensaje: 'Estado del pedido actualizado correctamente.',
      pedido: actualizado
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar el estado del pedido.' });
  }
});

// GET /api/admin/usuarios - Consultar usuarios registrados y su actividad
app.get('/api/admin/usuarios', requerirUsuario, requerirAdmin, async (req, res) => {
  try {
    const rows = await dbAll(`
      SELECT u.id_usuario, u.nombre_completo, u.correo,
             COALESCE(u.activo, 1) AS activo,
             a.rol_permiso,
             IFNULL(c.telefono, '') AS telefono,
             (SELECT COUNT(*) FROM PEDIDO p WHERE p.id_usuario = u.id_usuario) AS total_pedidos
      FROM USUARIO u
      LEFT JOIN ADMINISTRADOR a ON u.id_usuario = a.id_usuario
      LEFT JOIN CLIENTE c ON u.id_usuario = c.id_usuario
      ORDER BY u.id_usuario ASC
    `);

    res.json(
      rows.map((u) => ({
        id_usuario: u.id_usuario,
        nombre_completo: u.nombre_completo,
        correo: u.correo,
        telefono: u.telefono,
        rol: u.rol_permiso ? 'admin' : 'cliente',
        rol_permiso: u.rol_permiso || null,
        activo: Number(u.activo) === 1,
        total_pedidos: Number(u.total_pedidos || 0)
      }))
    );
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar usuarios.' });
  }
});

// PUT /api/admin/usuarios/:id - Administrar rol y estado (activo/inactivo) de una cuenta
app.put('/api/admin/usuarios/:id', requerirUsuario, requerirAdmin, async (req, res) => {
  try {
    const idUsuario = parseInt(req.params.id, 10);
    const { rol, activo } = req.body;

    if (!idUsuario || Number.isNaN(idUsuario)) {
      return res.status(400).json({ error: 'ID de usuario inválido.' });
    }

    const objetivo = await dbGet('SELECT id_usuario FROM USUARIO WHERE id_usuario = ?', [idUsuario]);
    if (!objetivo) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    // Evita que el administrador actual se quite permisos o se bloquee a sí mismo
    if (idUsuario === req.usuario.id_usuario) {
      if (rol && rol !== 'admin') {
        return res.status(400).json({ error: 'No puedes quitarte el rol de administrador a ti mismo.' });
      }
      if (activo === false || activo === 0) {
        return res.status(400).json({ error: 'No puedes desactivar tu propia cuenta.' });
      }
    }

    if (activo !== undefined) {
      const estadoNumerico = activo === true || activo === 1 || activo === '1' ? 1 : 0;
      await dbRun('UPDATE USUARIO SET activo = ? WHERE id_usuario = ?', [estadoNumerico, idUsuario]);
    }

    if (rol) {
      if (rol === 'admin') {
        await dbRun(
          "INSERT OR IGNORE INTO ADMINISTRADOR (id_usuario, rol_permiso) VALUES (?, 'ADMIN')",
          [idUsuario]
        );
      } else if (rol === 'cliente') {
        await dbRun('DELETE FROM ADMINISTRADOR WHERE id_usuario = ?', [idUsuario]);
        await dbRun('INSERT OR IGNORE INTO CLIENTE (id_usuario, telefono) VALUES (?, ?)', [idUsuario, '']);
      } else {
        return res.status(400).json({ error: 'Rol no válido. Usa "admin" o "cliente".' });
      }
    }

    res.json({ mensaje: 'Cuenta de usuario actualizada correctamente.' });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar el usuario.' });
  }
});

// Perfil de usuarios (API REST)

// GET /api/usuarios/perfil - Obtener datos actualizados del usuario autenticado
app.get('/api/usuarios/perfil', requerirUsuario, async (req, res) => {
  res.json({
    id_usuario: req.usuario.id_usuario,
    nombre_completo: req.usuario.nombre_completo,
    correo: req.usuario.correo,
    telefono: req.usuario.telefono || '',
    rol: req.usuario.rol,
    rol_permiso: req.usuario.rol_permiso || null
  });
});

// PUT /api/usuarios/perfil - Actualizar nombre, telefono y contraseña opcional
app.put('/api/usuarios/perfil', requerirUsuario, async (req, res) => {
  try {
    const { nombre_completo, telefono, contrasena } = req.body;
    const nombreLimpio = typeof nombre_completo === 'string' ? nombre_completo.trim() : '';
    const telefonoLimpio = typeof telefono === 'string' ? telefono.trim() : '';
    const contrasenaNueva = typeof contrasena === 'string' ? contrasena : '';

    if (!nombreLimpio) {
      return res.status(400).json({ error: 'El nombre completo es obligatorio.' });
    }

    if (contrasenaNueva && contrasenaNueva.length < 6) {
      return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
    }

    if (contrasenaNueva) {
      await dbRun(
        'UPDATE USUARIO SET nombre_completo = ?, contrasena = ? WHERE id_usuario = ?',
        [nombreLimpio, contrasenaNueva, req.usuario.id_usuario]
      );
    } else {
      await dbRun(
        'UPDATE USUARIO SET nombre_completo = ? WHERE id_usuario = ?',
        [nombreLimpio, req.usuario.id_usuario]
      );
    }

    // Garantiza el registro en CLIENTE antes de actualizar el teléfono
    await dbRun(
      'INSERT OR IGNORE INTO CLIENTE (id_usuario, telefono) VALUES (?, ?)',
      [req.usuario.id_usuario, telefonoLimpio]
    );
    await dbRun(
      'UPDATE CLIENTE SET telefono = ? WHERE id_usuario = ?',
      [telefonoLimpio, req.usuario.id_usuario]
    );

    res.json({
      mensaje: 'Perfil actualizado correctamente.',
      usuario: {
        id_usuario: req.usuario.id_usuario,
        nombre_completo: nombreLimpio,
        correo: req.usuario.correo,
        telefono: telefonoLimpio,
        rol: req.usuario.rol,
        rol_permiso: req.usuario.rol_permiso || null
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar el perfil.' });
  }
});

app.listen(PORT, () => {
  console.log(`Servidor de Vertex Collision ejecutándose en http://localhost:${PORT}`);
});