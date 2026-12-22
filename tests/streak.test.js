/*
  Tests de racha y puntos.

  Son funciones puras, asi que no levantan servidor ni tocan la base: se
  prueban los casos de borde reales (cambio de mes, año bisiesto, horario de
  verano) sin montar escenarios.
*/
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')

const { diasEntre, calcularRachas, calcularPuntos, diaSemana, esDiaDeDescanso, descansoMaximo } = require('../src/services/streak')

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

describe('racha con dias de descanso', () => {
    // Lunes a viernes. 2026-12-14 es lunes y 2026-12-21 el lunes siguiente.
    const LUN_A_VIE = { trainingDays: 5, trainingWeekdays: [1, 2, 3, 4, 5] }

    test('diaSemana: 0 es domingo', () => {
        assert.equal(diaSemana('2026-12-20'), 0)
        assert.equal(diaSemana('2026-12-14'), 1)
    })

    test('el fin de semana de descanso no corta la racha', () => {
        const dias = ['2026-12-21', '2026-12-18', '2026-12-17', '2026-12-16', '2026-12-15', '2026-12-14']
        assert.equal(calcularRachas(dias, '2026-12-21', LUN_A_VIE).actual, 6)
        // Sin plan, como antes: el finde la corta.
        assert.equal(calcularRachas(dias, '2026-12-21').actual, 1)
    })

    test('el domingo, con el ultimo entreno el viernes, la racha sigue viva', () => {
        const dias = ['2026-12-18', '2026-12-17']
        assert.equal(calcularRachas(dias, '2026-12-20', LUN_A_VIE).actual, 2)
        assert.equal(esDiaDeDescanso('2026-12-20', LUN_A_VIE), true)
        assert.equal(esDiaDeDescanso('2026-12-18', LUN_A_VIE), false)
    })

    test('faltar un dia de entreno corta la racha', () => {
        // Falto el miercoles 16.
        const dias = ['2026-12-17', '2026-12-15', '2026-12-14']
        assert.equal(calcularRachas(dias, '2026-12-17', LUN_A_VIE).actual, 1)
    })

    test('entrenar un dia de descanso suma igual', () => {
        const dias = ['2026-12-19', '2026-12-18']
        assert.equal(calcularRachas(dias, '2026-12-19', LUN_A_VIE).actual, 2)
    })

    test('sin dias fijos se toleran los descansos que da la semana', () => {
        assert.equal(descansoMaximo(5), 2)
        assert.equal(descansoMaximo(3), 2)
        assert.equal(descansoMaximo(2), 3)
        assert.equal(descansoMaximo(6), 1)
        assert.equal(descansoMaximo(7), 0)
        const plan = { trainingDays: 3, trainingWeekdays: [] }
        // Lunes, miercoles, viernes, lunes: huecos de 1, 1 y 2 dias.
        const dias = ['2026-12-21', '2026-12-18', '2026-12-16', '2026-12-14']
        assert.equal(calcularRachas(dias, '2026-12-21', plan).actual, 4)
        // Tres dias sin ir ya es demasiado para 3 por semana.
        assert.equal(calcularRachas(['2026-12-14'], '2026-12-18', plan).actual, 0)
        assert.equal(esDiaDeDescanso('2026-12-20', plan), false)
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
