/*
  Busqueda del catalogo con el catalogo real (sin base de datos).
  Cada caso es una busqueda que fallaba o salia mal ordenada antes.
*/
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const { catalogo } = require('./catalogFixture')
const { indexar, buscar, distancia } = require('../src/services/ranking')

const indice = catalogo().map(indexar)
const nombres = (lista) => lista.map(e => e.nameEs)

describe('Busqueda por relevancia', () => {

    test('"plano" trae los press y aperturas planas aunque el nombre no lo diga', () => {
        const { directos } = buscar(indice, 'plano')
        const n = nombres(directos)
        assert.equal(n[0], 'Press de banca plano')
        for (const esperado of ['Press de banca con mancuernas', 'Press de pecho en máquina', 'Press de banca en multipower']) {
            assert.ok(n.includes(esperado), `falta ${esperado}`)
        }
        // Ni inclinados ni la plancha (que esta a una letra de "plana").
        assert.ok(!n.includes('Press de banca inclinado'))
        assert.ok(!n.includes('Plancha'))
    })

    test('los parecidos son el mismo movimiento con otro angulo o equipo', () => {
        const { parecidos } = buscar(indice, 'banco plano')
        const n = nombres(parecidos)
        assert.ok(n.includes('Press de banca inclinado'))
        assert.ok(n.includes('Press de banca declinado'))
    })

    test('tolera errores de tipeo', () => {
        const { directos } = buscar(indice, 'pres de vanca')
        assert.ok(nombres(directos).includes('Press de banca plano'))
        assert.equal(nombres(buscar(indice, 'sentadila bulgara').directos)[0], 'Sentadilla búlgara')
    })

    test('el plural encuentra el singular y lo pone primero', () => {
        assert.equal(nombres(buscar(indice, 'dominadas').directos)[0], 'Dominada')
    })

    test('buscar un musculo prioriza los que lo trabajan como principal', () => {
        const primeros = buscar(indice, 'pecho').directos.slice(0, 4)
        for (const e of primeros) assert.equal(e.primaryMuscle, 'Chest', e.nameEs)
    })

    test('sin texto devuelve todo y sin parecidos', () => {
        const r = buscar(indice, '   ')
        assert.equal(r.directos.length, indice.length)
        assert.equal(r.parecidos.length, 0)
    })

    test('nombres de gimnasio: banco scott, vuelos, sillon, camilla', () => {
        const primero = (q) => buscar(indice, q).directos[0]?.nameEs
        assert.equal(primero('banco scott'), 'Curl predicador')
        assert.equal(primero('vuelos laterales'), 'Elevación lateral')
        assert.equal(primero('sillon de cuadriceps'), 'Extensión de cuádriceps')
        assert.ok(primero('camilla').startsWith('Curl femoral'))
    })

    test('a igual relevancia gana el ejercicio comun y simple', () => {
        const primero = (q) => buscar(indice, q).directos[0]?.nameEs
        assert.equal(primero('press banc'), 'Press de banca plano')
        assert.equal(primero('curl'), 'Curl de bíceps')
        assert.equal(primero('remo'), 'Remo con barra')
        assert.equal(primero('jalon'), 'Jalón al pecho')
        assert.equal(primero('inclinado mancuernas'), 'Press inclinado con mancuernas')
    })

    test('distancia de edicion', () => {
        assert.equal(distancia('banca', 'vanca', 2), 1)
        assert.equal(distancia('press', 'pres', 2), 1)
        assert.ok(distancia('remo', 'curl', 1) > 1)
    })
})
