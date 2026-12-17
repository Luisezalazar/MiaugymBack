const jwt = require('jsonwebtoken')

/*
  Token de sesion.

  Antes duraba 1 hora: un entrenamiento largo (pierna, 23 series) terminaba
  con "Invalid Token" al guardar. Ahora dura 30 dias y la app lo renueva
  cada vez que se abre (GET /register/verify devuelve uno nuevo), asi que
  mientras uses la app no se vence. Si pasan 30 dias sin abrirla, pide
  entrar de nuevo. Configurable con JWT_EXPIRES_IN.
*/
const DURACION = process.env.JWT_EXPIRES_IN || '30d'

const firmarToken = (person) =>
    jwt.sign({ id: person.id, user: person.user }, process.env.JWT_SECRET, { expiresIn: DURACION })

module.exports = { firmarToken, DURACION }
