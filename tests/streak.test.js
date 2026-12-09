/*
  Tests de racha y puntos.

  Son funciones puras, asi que no levantan servidor ni tocan la base: se
  prueban los casos de borde reales (cambio de mes, año bisiesto, horario de
  verano) sin montar escenarios.
*/
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')

const { diasEntre, calcularRachas, calcularPuntos } = require('../src/services/streak')

describe('diasEntre', () => {

    test('cuenta dias consecutivos', () => {
        assert.equal(diasEntre('2026-12-08', '2026-12-09'), 1)
        assert.equal(diasEntre('2026-12-09', '2026-12-09'), 0)
    })

    test('cruza el cambio de mes', () => {
        assert.equal(diasEntre('2026-11-30', '2026-12-01'), 1)
    })

    test('cruza el cambio de año', () => {
        assert.equal(diasEntre('2026-12-31', '2027-01-01'), 1)
    })

    test('contempla el 29 de febrero en año bisiesto', () => {
        // 2028 es bisiesto: del 28 al 29 hay un dia, no dos.
        assert.equal(diasEntre('2028-02-28', '2028-02-29'), 1)
        assert.equal(diasEntre('2028-02-29', '2028-03-01'), 1)
    })

    test('no se corre con el horario de verano', () => {
        /*
          En zonas con DST el salto cae en estas fechas y la diferencia local
          da 23 o 25 horas. Usando Date.UTC el resultado sigue siendo 1.
        */
        assert.equal(diasEntre('2027-03-13', '2027-03-14'), 1)
        assert.equal(diasEntre('2027-11-06', '2027-11-07'), 1)
    })
})

describe('calcularRachas', () => {

    test('sin entrenamientos, todo en cero', () => {
        assert.deepEqual(calcularRachas([], '2026-12-09'), { actual: 0, maxima: 0 })
    })

    test('entrenar hoy arranca la racha en 1', () => {
        const r = calcularRachas(['2026-12-09'], '2026-12-09')
        assert.equal(r.actual, 1)
    })

    test('dias consecutivos suman', () => {
        const dias = ['2026-12-09', '2026-12-08', '2026-12-07']
        assert.equal(calcularRachas(dias, '2026-12-09').actual, 3)
    })

    test('haber entrenado ayer NO rompe la racha', () => {
        /*
          Si entrenaste ayer y hoy todavia no fuiste, la racha sigue viva: se
          pierde recien cuando pasa un dia entero sin entrenar.
        */
        const dias = ['2026-12-08', '2026-12-07']
        assert.equal(calcularRachas(dias, '2026-12-09').actual, 2)
    })

    test('dos dias sin entrenar cortan la racha', () => {
        const dias = ['2026-12-07', '2026-12-06']
        assert.equal(calcularRachas(dias, '2026-12-09').actual, 0)
    })

    test('la racha maxima sobrevive aunque la actual se haya cortado', () => {
        const dias = ['2026-12-01', '2026-11-20', '2026-11-19', '2026-11-18', '2026-11-17']
        const r = calcularRachas(dias, '2026-12-09')
        assert.equal(r.actual, 0, 'la actual esta cortada')
        assert.equal(r.maxima, 4, 'la mejor racha fue de 4 dias')
    })

    test('la racha cruza el cambio de mes', () => {
        const dias = ['2026-12-01', '2026-11-30', '2026-11-29']
        assert.equal(calcularRachas(dias, '2026-12-01').actual, 3)
    })

    test('la actual cuenta para la maxima cuando es la mejor', () => {
        const dias = ['2026-12-09', '2026-12-08', '2026-12-07', '2026-12-06']
        const r = calcularRachas(dias, '2026-12-09')
        assert.equal(r.actual, 4)
        assert.equal(r.maxima, 4)
    })
})

describe('calcularPuntos', () => {

    test('suma sesiones, series y racha', () => {
        // 3 sesiones (30) + 24 series (24) + racha de 3 (15)
        assert.equal(calcularPuntos({ sesiones: 3, series: 24, rachaMaxima: 3 }), 69)
    })

    test('sin datos da cero', () => {
        assert.equal(calcularPuntos({}), 0)
    })

    test('crece con la constancia', () => {
        const pocas = calcularPuntos({ sesiones: 2, series: 10, rachaMaxima: 1 })
        const muchas = calcularPuntos({ sesiones: 10, series: 80, rachaMaxima: 7 })
        assert.ok(muchas > pocas)
    })
})
