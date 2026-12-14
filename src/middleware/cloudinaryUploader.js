const multer = require('multer');
const { v2: cloudinary } = require('cloudinary');

cloudinary.config({
  cloud_name: process.env.CLOUD_NAME,
  api_key: process.env.API_KEY,
  api_secret: process.env.API_SECRET,
});

const MAX_ARCHIVOS = 5
const MAX_BYTES = 8 * 1024 * 1024  // 8 MB: sobra para una foto de celular

/*
  multer guarda los archivos en memoria. Sin limites, cualquiera podia mandar
  archivos de cualquier tamaño y llenar la RAM del servidor (512 MB en el plan
  gratis de Render). Por eso tambien la ruta tiene que validar el login ANTES
  de llamar a multer, no despues.
*/
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: MAX_ARCHIVOS },
  fileFilter: (req, file, cb) => {
    // Solo imagenes: a Cloudinary no tiene que llegar un PDF o un ejecutable.
    if (file.mimetype && file.mimetype.startsWith('image/')) return cb(null, true)
    const err = new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname)
    err.message = 'Only image files are allowed'
    cb(err)
  },
});

/*
  Envuelve upload.array para responder 400 con un mensaje claro. Sin esto, un
  archivo de mas llegaba al manejador de errores por defecto de Express como
  un 500 con una pagina HTML que el front no puede leer.
*/
const subirImagenes = (campo) => (req, res, next) => {
  upload.array(campo, MAX_ARCHIVOS)(req, res, (err) => {
    if (!err) return next()
    if (err instanceof multer.MulterError) {
      const mensajes = {
        LIMIT_FILE_SIZE: `Each image must be ${MAX_BYTES / 1024 / 1024} MB or less`,
        LIMIT_FILE_COUNT: `You can upload up to ${MAX_ARCHIVOS} images`,
      }
      return res.status(400).json({ error: mensajes[err.code] || err.message, code: err.code })
    }
    next(err)
  })
}

const uploadToCloudinary = async (fileBuffer, folder) => {
  return new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ folder }, (error, result) => {
        if (error) return reject(error);
        resolve(result);
      })
      .end(fileBuffer);
  });
};

/*
  public_id a partir de la URL guardada. Ej:
  .../image/upload/v1712345/miauGym/goals/abc123.jpg -> miauGym/goals/abc123
  Se toma todo lo que viene despues de la version, asi funciona con cualquier
  carpeta y no solo con la que estaba escrita a mano en dos lugares.
*/
const publicIdDe = (url) => {
  const m = /\/upload\/(?:v\d+\/)?(.+)\.[a-z0-9]+$/i.exec(String(url || ''))
  return m ? m[1] : null
};

/* Borra imagenes de Cloudinary sin cortar el flujo si alguna falla. */
const borrarDeCloudinary = async (urls) => {
  for (const url of urls) {
    const id = publicIdDe(url)
    if (!id) continue
    try {
      // destroy no lanza error si no encuentra la imagen: responde
      // { result: 'not found' }. Sin este chequeo, un public_id mal calculado
      // dejaba la foto huerfana en Cloudinary sin que nadie se enterara.
      const r = await cloudinary.uploader.destroy(id)
      if (r?.result !== 'ok') console.warn('Cloudinary no borro la imagen:', id, r?.result)
    } catch (error) {
      // Una imagen huerfana en Cloudinary es un problema menor que dejar al
      // usuario sin poder borrar su registro.
      console.error('No se pudo borrar de Cloudinary:', id, error.message)
    }
  }
};

module.exports = {
  upload,
  subirImagenes,
  uploadToCloudinary,
  publicIdDe,
  borrarDeCloudinary,
  MAX_ARCHIVOS,
  MAX_BYTES,
};
