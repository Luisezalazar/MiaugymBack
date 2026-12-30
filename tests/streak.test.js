/*
  Tests de racha y puntos.

  Son funciones puras, asi que no levantan servidor ni tocan la base: se
  prueban los casos de borde reales (cambio de mes, año bisiesto, horario de
  verano) sin montar escenarios.
*/
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')

const { diasEntre, calcularRachas, calcularPuntos, diaSemana, esDiaDeDescanso, descansoMaximo, cambiosActivos } = require('../src/services/streak')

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

describe('racha con dias cambiados', () => {
    // Semana del lunes 2026-12-14; miercoles 16, sabado 19, domingo 20.
    const LUN_A_VIE = { trainingDays: 5, trainingWeekdays: [1, 2, 3, 4, 5] }
    const racha = (dias, hoy, cambios, plan = LUN_A_VIE) =>
        calcularRachas(dias, hoy, plan, cambiosActivos(cambios, plan, dias)).actual
    const descansa = (fecha, cambios, dias = [], plan = LUN_A_VIE) =>
        esDiaDeDescanso(fecha, plan, cambiosActivos(cambios, plan, dias))
    const MIE_A_SAB = [{ date: '2026-12-16', movedTo: '2026-12-19' }]

    test('pasar el miercoles al sabado no corta la racha', () => {
        const dias = ['2026-12-19', '2026-12-18', '2026-12-17', '2026-12-15', '2026-12-14']
        assert.equal(racha(dias, '2026-12-19', []), 3)
        assert.equal(racha(dias, '2026-12-19', MIE_A_SAB), 5)
        // Antes de que llegue el sabado, tampoco.
        assert.equal(racha(dias.slice(1), '2026-12-18', MIE_A_SAB), 4)
    })

    test('el dia nuevo es de entreno y el cambiado, de descanso', () => {
        assert.equal(descansa('2026-12-16', MIE_A_SAB), true)
        assert.equal(descansa('2026-12-19', MIE_A_SAB), false)
        assert.equal(descansa('2026-12-19', []), true)
        // Solo esa semana: el miercoles y el sabado siguientes, como siempre.
        assert.equal(descansa('2026-12-23', MIE_A_SAB), false)
        assert.equal(descansa('2026-12-26', MIE_A_SAB), true)
    })

    test('si tampoco se entrena el sabado, la racha se corta', () => {
        const dias = ['2026-12-18', '2026-12-17', '2026-12-15']
        assert.equal(racha(dias, '2026-12-19', MIE_A_SAB), 3, 'el sabado todavia esta a tiempo')
        assert.equal(racha(dias, '2026-12-20', MIE_A_SAB), 0)
    })

    test('el sabado se puede volver a pasar o dejar libre', () => {
        const dias = ['2026-12-18', '2026-12-17', '2026-12-15']
        assert.equal(racha(dias, '2026-12-20', [...MIE_A_SAB, { date: '2026-12-19', movedTo: '2026-12-20' }]), 3)
        assert.equal(racha(dias, '2026-12-21', [...MIE_A_SAB, { date: '2026-12-19', movedTo: null }]), 3)
    })

    test('un dia libre no corta ni suma', () => {
        const dias = ['2026-12-17', '2026-12-15', '2026-12-14']
        assert.equal(racha(dias, '2026-12-17', [{ date: '2026-12-16', movedTo: null }]), 3)
    })

    test('una semana entera libre no corta la racha', () => {
        const libres = ['14', '15', '16', '17', '18'].map(d => ({ date: `2026-12-${d}`, movedTo: null }))
        assert.equal(racha(['2026-12-21', '2026-12-11'], '2026-12-21', libres), 2)
        assert.equal(racha(['2026-12-21', '2026-12-11'], '2026-12-21', libres.slice(1)), 1)
    })

    test('si al final entreno el dia que habia pasado, el sabado no se debe', () => {
        const dias = ['2026-12-18', '2026-12-17', '2026-12-16']
        assert.equal(racha(dias, '2026-12-20', MIE_A_SAB), 3)
    })

    test('quitado el primer cambio, el que dependia de el no exige nada', () => {
        const suelto = [{ date: '2026-12-19', movedTo: '2026-12-20' }]
        assert.deepEqual(cambiosActivos(suelto, LUN_A_VIE), [])
        assert.equal(racha(['2026-12-18'], '2026-12-21', suelto), 1)
    })

    test('sin dias fijos, el dia libre no gasta los de descanso', () => {
        const plan = { trainingDays: 3, trainingWeekdays: [] }
        const libre = [{ date: '2026-12-16', movedTo: null }]
        assert.equal(racha(['2026-12-14'], '2026-12-18', [], plan), 0)
        assert.equal(racha(['2026-12-14'], '2026-12-18', libre, plan), 1)
        assert.equal(descansa('2026-12-16', libre, [], plan), true)
        // Sin ningun plan: dias corridos, salvo el libre.
        assert.equal(racha(['2026-12-17', '2026-12-15'], '2026-12-17', libre, null), 2)
    })
})

describe('racha con faltas anotadas', () => {
    const falta = [{ date: '2026-12-16', movedTo: null, missed: true }]
    const actual = (dias, hoy, plan) => calcularRachas(dias, hoy, plan, cambiosActivos(falta, plan, dias)).actual

    test('corta con dias fijos, con dias por semana y sin plan', () => {
        const fijos = { trainingWeekdays: [1, 2, 3, 4, 5] }
        assert.equal(actual(['2026-12-17', '2026-12-15', '2026-12-14'], '2026-12-17', fijos), 1)
        // 3 por semana tolera dos dias de descanso, pero esto no fue un descanso.
        assert.equal(actual(['2026-12-17', '2026-12-15'], '2026-12-17', { trainingDays: 3 }), 1)
        assert.equal(actual(['2026-12-17', '2026-12-15'], '2026-12-17', null), 1)
    })

    test('la de hoy corta ya, y si al final entrenaste no cuenta', () => {
        assert.equal(actual(['2026-12-15'], '2026-12-16', { trainingDays: 3 }), 0)
        assert.equal(actual(['2026-12-16', '2026-12-15'], '2026-12-16', { trainingDays: 3 }), 2)
    })

    test('no es un dia de descanso', () => {
        assert.equal(esDiaDeDescanso('2026-12-16', { trainingWeekdays: [3] }, falta), false)
        assert.equal(esDiaDeDescanso('2026-12-16', null, falta), false)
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
