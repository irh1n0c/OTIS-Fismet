const mongoose = require('mongoose');
const Bloque = require('../models/MongoModelo');

/**
 * @desc    Crear un nuevo reporte
 * @route   POST /api/reportes
 * @access  Public (por ahora)
 */
exports.crearReporte = async (req, res) => {
  try {
    console.log("========== INICIANDO crearReporte ==========");
    console.log("Método HTTP:", req.method);
    console.log("Ruta:", req.path || req.url);
    console.log("BODY COMPLETO:", req.body);
    console.log("observaciones:", req.body.observaciones);
    const { departamento, nombreCliente, metrologo, codigoEquipo, observaciones } = req.body;
    const metrologoAsignado = metrologo?.trim() || req.user?.name;

    if (!metrologoAsignado) {
      return res.status(400).json({ msg: 'No se pudo determinar el metrólogo del reporte.' });
    }
    // 2. Verificamos si este codigoEquipo ya existe en CUALQUIER bloque
    const reporteExistente = await Bloque.findOne({ "reportes.codigoEquipo": codigoEquipo });

    if (reporteExistente) {
      return res.status(400).json({
        msg: `Error: El código de equipo '${codigoEquipo}' ya existe en el bloque del cliente '${reporteExistente.nombreCliente}'.`
      });
    }
    // 3. Los archivos subidos vienen en 'req.files' (como un array) - ahora en memoria
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ msg: 'No se subieron imágenes.' });
    }

    // 4. Subir cada archivo a R2 y formatear las entradas para el Schema
    const { uploadToR2 } = require('../config/r2.js');
    const folder = 'reportes-otis';
    const uploadedUrls = await Promise.all(
      req.files.map(file => uploadToR2(file.buffer, file.originalname, file.mimetype, folder))
    );

    const imagenesParaGuardar = uploadedUrls.map(url => ({
      url,
      public_id: url.split('/').pop()
    }));

    // 5. Creamos el objeto del nuevo reporte individual
    const nuevoReporte = {
      metrologo: metrologoAsignado,
      codigoEquipo,
      observaciones: observaciones || '',
      imagenesEquipo: imagenesParaGuardar
    };

    // 6. Añadimos el reporte al bloque correspondiente
    const bloqueActualizado = await Bloque.findOneAndUpdate(
      { departamento, nombreCliente },
      { $push: { reportes: nuevoReporte } },
      { new: true, upsert: true } // Crea el bloque si no existe
    );

    // 7. Enviamos respuesta de éxito
    res.status(201).json({
      msg: 'Reporte creado exitosamente',
      reporte: bloqueActualizado
    });

  } catch (err) {
    console.error("EL ERROR COMPLETO DEL BACKEND ES:", err);
    // Esto solo se activará si dos usuarios envían el mismo código al mismo tiempo.
    if (err.code === 11000) {
      if (err.keyPattern && err.keyPattern['reportes.codigoEquipo']) {
        return res.status(400).json({ msg: `Error: El código de equipo '${codigoEquipo}' ya existe.` });
      }
      if (err.keyPattern && err.keyPattern.departamento) {
        return res.status(400).json({ msg: `Error: El bloque para '${departamento}' y '${nombreCliente}' ya existe.` });
      }
    }

    if (err.name === 'ValidationError') {
      const messages = Object.values(err.errors).map(val => val.message);
      return res.status(400).json({ msg: messages.join(', ') });
    }

    res.status(500).send('Error del Servidor');
  }
};


/**
 * @desc    Obtener los últimos bloques creados o actualizados (por defecto 10)
 * @route   GET /api/reportes/recientes
 * @access  Public
 */
exports.obtenerBloquesRecientes = async (req, res) => {
  try {
    const rawLimit = parseInt(req.query.limit, 10);
    const limit = !Number.isNaN(rawLimit) && rawLimit > 0 ? rawLimit : 10;

    const bloques = await Bloque.find()
      .sort({ updatedAt: -1, createdAt: -1, _id: -1 })
      .limit(limit);

    res.json(bloques);
  } catch (err) {
    console.error("Error al obtener bloques recientes:", err.message);
    res.status(500).send('Error del Servidor');
  }
};

/**
 * @desc    Obtener todos los reportes
 * @route   GET /api/reportes
 * @access  Public (para el admin)
 */
exports.obtenerReportes = async (req, res) => {
  try {
    if (req.query.recientes !== undefined) {
      const rawRecientes = parseInt(req.query.recientes, 10);
      const limitRecientes = !Number.isNaN(rawRecientes) && rawRecientes > 0 ? rawRecientes : 10;
      const bloques = await Bloque.find()
        .sort({ updatedAt: -1, createdAt: -1, _id: -1 })
        .limit(limitRecientes);
      return res.json(bloques);
    }

    const rawPage = parseInt(req.query.page, 10);
    const rawLimit = parseInt(req.query.limit, 10);
    const equipo = typeof req.query.equipo === 'string' ? req.query.equipo.trim() : '';
    const equipoRegex = equipo
      ? new RegExp(equipo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      : null;

    const page = !Number.isNaN(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = !Number.isNaN(rawLimit) && rawLimit > 0 ? rawLimit : 10;
    const shouldPaginate = req.query.page !== undefined || req.query.limit !== undefined;

    const pipeline = [
      { $sort: { updatedAt: -1 } },
      {
        $unwind: {
          path: "$reportes",
          preserveNullAndEmptyArrays: true
        }
      },
      ...(equipoRegex ? [{ $match: { "reportes.codigoEquipo": equipoRegex } }] : []),
      { $sort: { "reportes.fecha": -1 } },
      {
        $group: {
          _id: "$_id",
          departamento: { $first: "$departamento" },
          nombreCliente: { $first: "$nombreCliente" },
          createdAt: { $first: "$createdAt" },
          updatedAt: { $first: "$updatedAt" },
          reportes: { $push: "$reportes" }
        }
      },
      { $sort: { updatedAt: -1 } }
    ];

    if (shouldPaginate) {
      const totalItems = await Bloque.countDocuments(
        equipoRegex ? { "reportes.codigoEquipo": equipoRegex } : {}
      );
      const totalPages = Math.max(1, Math.ceil(totalItems / limit));
      const skip = (page - 1) * limit;

      const bloques = await Bloque.aggregate([
        ...pipeline,
        { $skip: skip },
        { $limit: limit }
      ]);

      return res.json({
        bloques,
        page,
        totalPages,
        totalItems
      });
    }

    const bloques = await Bloque.aggregate(pipeline);
    res.json(bloques);

  } catch (err) {
    console.error(err.message);
    res.status(500).send('Error del Servidor');
  }
};

/**
 * @desc    Actualizar imágenes de un reporte (agregar nuevas y/o eliminar existentes)
 * @route   PATCH /api/reportes/imagenes
 * @access  Public
 */
exports.actualizarImagenesReporte = async (req, res) => {
  try {
    console.log('========== INICIANDO actualizarImagenesReporte ==========');
    console.log('req.method:', req.method);
    console.log('req.path:', req.path);
    console.log('req.url:', req.url);
    console.log('req.files:', req.files ? `${req.files.length} archivos` : 'undefined');
    console.log('req.body:', req.body);
    
    const { codigoEquipo } = req.body; // El código para encontrar el reporte
    
    // Obtener los public_ids de las imágenes a eliminar desde FormData
    let imagenesAEliminar = [];
    if (req.body.imagenesAEliminar) {
      // Si es un array, usarlo directamente; si es string, convertir a array
      imagenesAEliminar = Array.isArray(req.body.imagenesAEliminar) 
        ? req.body.imagenesAEliminar 
        : [req.body.imagenesAEliminar];
    }
    
    console.log('imagenesAEliminar:', imagenesAEliminar);
    console.log('codigoEquipo:', codigoEquipo);

    const { uploadToR2, deleteFromR2 } = require('../config/r2.js');
    const folder = 'reportes-otis';

    // 1. PASO 1: Eliminar imágenes si hay
    if (imagenesAEliminar.length > 0) {
      console.log('Imágenes a eliminar:', imagenesAEliminar);
      
      // Buscar el reporte para obtener las URLs completas de las imágenes
      const bloque = await Bloque.findOne({ "reportes.codigoEquipo": codigoEquipo });
      if (bloque) {
        const reporte = bloque.reportes.find(r => r.codigoEquipo === codigoEquipo);
        if (reporte && reporte.imagenesEquipo.length > 0) {
          // Filtrar las imágenes que coinciden con los public_ids a eliminar
          const imagenesAEliminarObjetos = reporte.imagenesEquipo.filter(img => 
            imagenesAEliminar.includes(img.public_id)
          );

          console.log(`Encontradas ${imagenesAEliminarObjetos.length} imágenes para eliminar`);

          const resultadosEliminacion = [];
          // Eliminar de R2
          for (const imagen of imagenesAEliminarObjetos) {
            try {
              await deleteFromR2(imagen.url);
              console.log(`✓ Eliminada de R2: ${imagen.public_id}`);
              resultadosEliminacion.push({ public_id: imagen.public_id, success: true });
            } catch (deleteError) {
              console.error(`✗ Error al eliminar de R2: ${imagen.public_id} - ${deleteError.message}`);
              resultadosEliminacion.push({ public_id: imagen.public_id, success: false, error: deleteError.message });
              // Continuar con las siguientes imágenes pero registrar el error
            }
          }

          // Verificar si hubo fallos críticos
          const fallos = resultadosEliminacion.filter(r => !r.success);
          if (fallos.length > 0) {
            console.warn(`⚠️ Fallos en eliminación de R2: ${fallos.length} de ${resultadosEliminacion.length}`);
          }

          // Eliminar del array en MongoDB
          await Bloque.findOneAndUpdate(
            { "reportes.codigoEquipo": codigoEquipo },
            {
              $pull: {
                "reportes.$.imagenesEquipo": {
                  public_id: { $in: imagenesAEliminar }
                }
              }
            },
            { new: true }
          );
          console.log(`✓ Imágenes eliminadas de MongoDB`);
        }
      }
    }

    // 2. PASO 2: Agregar nuevas imágenes si hay archivos
    let bloqueActualizado = null;
    if (req.files && req.files.length > 0) {
      console.log(`Procesando ${req.files.length} nuevas imágenes...`);
      
      const uploadedUrls = await Promise.all(
        req.files.map(file => uploadToR2(file.buffer, file.originalname, file.mimetype, folder))
      );

      const imagenesParaGuardar = uploadedUrls.map(url => ({
        url,
        public_id: url.split('/').pop()
      }));

      // Encontramos el Bloque que contiene el reporte con 'codigoEquipo'
      bloqueActualizado = await Bloque.findOneAndUpdate(
        { "reportes.codigoEquipo": codigoEquipo }, // Filtro: Encuentra el bloque
        {
          $push: {
            "reportes.$.imagenesEquipo": { $each: imagenesParaGuardar }
          }
        },
        { new: true } // Devuelve el documento actualizado
      );
      console.log(`✓ ${imagenesParaGuardar.length} nuevas imágenes agregadas`);
    } else {
      // Si no hay archivos nuevos, solo obtener el documento actualizado después de eliminar
      bloqueActualizado = await Bloque.findOne({ "reportes.codigoEquipo": codigoEquipo });
    }

    if (!bloqueActualizado) {
      return res.status(404).json({ msg: `No se encontró ningún reporte con el código ${codigoEquipo}.` });
    }

    res.status(200).json({
      msg: 'Imágenes actualizadas exitosamente',
      bloque: bloqueActualizado
    });

  } catch (err) {
    console.error("❌ EL ERROR COMPLETO DEL BACKEND ES:", err);
    res.status(500).json({ msg: 'Error del Servidor', error: err.message });
  }
};

/**
 * @desc    Crear un bloque nuevo (sin reportes iniciales)
 * @route   POST /api/reportes/bloque
 * @access  Public
 */
exports.crearBloqueVacio = async (req, res) => {
  try {
    const { departamento, nombreCliente } = req.body;
    if (!departamento || !nombreCliente) {
      return res.status(400).json({ msg: 'Departamento y Cliente son obligatorios.' });
    }
    let bloque = await Bloque.findOne({ departamento, nombreCliente });
    
    if (bloque) {
      return res.status(200).json({ 
        msg: 'El bloque ya existía. Seleccionado correctamente.', 
        bloque 
      });
    }
    // 3. Crear nuevo bloque
    bloque = new Bloque({
      departamento,
      nombreCliente,
      reportes: [] // Array vacío
    });

    await bloque.save();

    res.status(201).json({ 
      msg: 'Bloque creado exitosamente', 
      bloque 
    });

  } catch (err) {
    console.error("Error creando bloque:", err);
    // Capturar error de duplicado (por si acaso)
    if (err.code === 11000) {
      return res.status(400).json({ msg: 'Este bloque ya existe.' });
    }
    res.status(500).send('Error del Servidor');
  }
};

/**
 * @desc    Actualizar lugar (departamento) y cliente (nombreCliente) de un bloque
 * @route   PATCH /api/reportes/bloque/:bloqueId
 */
exports.actualizarBloque = async (req, res) => {
  try {
    const { bloqueId } = req.params;
    const departamento = typeof req.body.departamento === 'string' ? req.body.departamento.trim() : '';
    const nombreCliente = typeof req.body.nombreCliente === 'string' ? req.body.nombreCliente.trim() : '';

    if (!mongoose.Types.ObjectId.isValid(bloqueId)) {
      return res.status(400).json({ msg: 'ID de bloque inválido.' });
    }

    if (!departamento || !nombreCliente) {
      return res.status(400).json({ msg: 'El lugar y el cliente son obligatorios.' });
    }

    const duplicado = await Bloque.findOne({
      _id: { $ne: bloqueId },
      departamento,
      nombreCliente,
    });
    if (duplicado) {
      return res.status(400).json({ msg: 'Ya existe otro bloque con ese lugar y cliente.' });
    }

    const bloqueActualizado = await Bloque.findByIdAndUpdate(
      bloqueId,
      { $set: { departamento, nombreCliente } },
      { new: true }
    );

    if (!bloqueActualizado) {
      return res.status(404).json({ msg: 'Bloque no encontrado.' });
    }

    res.status(200).json({
      msg: 'Bloque actualizado exitosamente',
      bloque: bloqueActualizado,
    });
  } catch (err) {
    console.error('Error actualizando bloque:', err);
    if (err.code === 11000) {
      return res.status(400).json({ msg: 'Ya existe otro bloque con ese lugar y cliente.' });
    }
    if (err.name === 'ValidationError') {
      const messages = Object.values(err.errors).map((val) => val.message);
      return res.status(400).json({ msg: messages.join(', ') });
    }
    res.status(500).json({ msg: 'Error del Servidor', error: err.message });
  }
};

/**
 * @desc    Eliminar un bloque y sus imágenes asociadas en R2
 * @route   DELETE /api/reportes/bloque/:bloqueId
 */
exports.eliminarBloque = async (req, res) => {
  try {
    const { bloqueId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(bloqueId)) {
      return res.status(400).json({ msg: 'ID de bloque inválido.' });
    }

    const bloque = await Bloque.findById(bloqueId);
    if (!bloque) {
      return res.status(404).json({ msg: 'Bloque no encontrado.' });
    }

    const imagenesAEliminar = [];
    for (const reporte of bloque.reportes || []) {
      for (const img of reporte.imagenesEquipo || []) {
        const ref = img.url || img.public_id;
        if (ref) imagenesAEliminar.push(ref);
      }
    }

    if (imagenesAEliminar.length > 0) {
      const { deleteFromR2 } = require('../config/r2.js');
      const resultados = await Promise.allSettled(
        imagenesAEliminar.map((ref) => deleteFromR2(ref))
      );
      const fallos = resultados.filter((r) => r.status === 'rejected');
      if (fallos.length > 0) {
        console.warn(`Advertencia: ${fallos.length}/${imagenesAEliminar.length} imágenes no pudieron eliminarse de R2 al borrar el bloque ${bloqueId}.`);
      }
    }

    await bloque.deleteOne();

    res.status(200).json({
      msg: 'Bloque eliminado correctamente',
      bloqueId,
    });
  } catch (err) {
    console.error('Error eliminando bloque:', err);
    res.status(500).json({ msg: 'Error del Servidor' });
  }
};
