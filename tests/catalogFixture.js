/*
  Catalogo real armado igual que el seed (exercises.json + nombres en
  español + texto de busqueda), sin base de datos. Para probar la busqueda
  con los nombres de verdad.
*/
const ejercicios = require('../prisma/data/exercises.json')
const nombresEs = require('../prisma/data/names-es.json')
const { construirTextoDeBusqueda } = require('../src/services/search')

const catalogo = () => ejercicios.map((e, i) => {
    const nameEs = nombresEs[e.name] || null
    return { ...e, id: i + 1, nameEs, searchText: construirTextoDeBusqueda(e, nameEs) }
})

module.exports = { catalogo }
