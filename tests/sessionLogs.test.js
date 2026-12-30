/*
  Tests del normalizador de registros: lo que el cliente manda contra lo que
  se guarda. Funcion pura, sin base de datos.
*/
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const { normalizarRegistro, serieMasPesada } = require('../src/services/sessionLogs')

describe('normalizarRegistro con peso por serie', () => {

    test('deriva series hechas y peso de la mejor serie', () => {
        const r = normalizarRegistro({
            name: 'Press de banca plano', setWeights: ['60', '62,5', '60'],
            completedSets: 99, weight: '1', plannedSets: 4, repetitions: '8',
        }, 0)
        // El servidor no confia en completedSets/weight si vienen las series.
        assert.equal(r.completedSets, 3)
        assert.equal(r.weight, '62,5')
        assert.deepEqual(r.setWeights, ['60', '62,5', '60'])
    })

    test('guarda las reps de cada serie alineadas con los pesos', () => {
        const r = normalizarRegistro({
            name: 'Press', setWeights: ['60', '60', '62,5'], setReps: ['10', ' 9 ', '8', '99'], repetitions: '8-10',
        }, 0)
        assert.deepEqual(r.setReps, ['10', '9', '8'])

        // De menos: las que faltan quedan vacias (= lo planeado).
        const corto = normalizarRegistro({ name: 'Press', setWeights: ['60', '60'], setReps: ['10'] }, 0)
        assert.deepEqual(corto.setReps, ['10', ''])

        // Sin ninguna anotada se guarda vacio, como los registros viejos.
        const nada = normalizarRegistro({ name: 'Press', setWeights: ['60'], setReps: [''] }, 0)
        assert.deepEqual(nada.setReps, [])
    })

    test('conserva el texto tal como lo escribio el usuario', () => {
        assert.equal(serieMasPesada(['7,5', '10', '9']), '10')
        assert.equal(serieMasPesada(['7,5', '7.5']), '7,5')
    })

    test('si ninguna serie es medible usa la primera', () => {
        const r = normalizarRegistro({ name: 'Dominada', setWeights: ['corporal', 'corporal'] }, 0)
        assert.equal(r.weight, 'corporal')
        assert.equal(r.completedSets, 2)
    })

    test('sin series mantiene el formato anterior (cola offline vieja)', () => {
        /*
          Un entrenamiento encolado sin señal con la version anterior de la app
          no trae setWeights. Tiene que seguir guardandose igual que antes.
        */
        const r = normalizarRegistro({ name: 'Remo', weight: '50', completedSets: '3', plannedSets: 4 }, 2)
        assert.deepEqual(r.setWeights, [])
        assert.equal(r.weight, '50')
        assert.equal(r.completedSets, 3)
        assert.equal(r.order, 2)
    })

    test('limita la cantidad de series y el largo de cada peso', () => {
        const r = normalizarRegistro({ name: 'x', setWeights: Array(80).fill('a'.repeat(100)) }, 0)
        assert.equal(r.setWeights.length, 50)
        assert.equal(r.setWeights[0].length, 30)
    })

    test('completedSets negativo se lleva a cero', () => {
        const r = normalizarRegistro({ name: 'x', completedSets: '-3', weight: '10' }, 0)
        assert.equal(r.completedSets, 0)
    })
})

test('drop sets: las bajadas van por serie y no cuentan como series', () => {
    const { volumenDeRegistro } = require('../src/services/metrics')
    const r = normalizarRegistro({
        name: 'Curl', repetitions: '10', setWeights: ['20', '20'], setReps: ['10', '10'],
        setDrops: [[], [{ weight: '15', reps: '8' }, { weight: '', reps: '' }]],
    }, 0)
    assert.equal(r.completedSets, 2)
    assert.deepEqual(r.setDrops, [[], [{ weight: '15', reps: '8' }]])
    assert.equal(volumenDeRegistro(r), 400 + 120)
    assert.equal(normalizarRegistro({ name: 'x', setWeights: ['20'], setDrops: [[]] }, 0).setDrops, undefined)
    assert.equal(normalizarRegistro({ name: 'x', setWeights: ['20'], setDrops: 'nada' }, 0).setDrops, undefined)
})

test('la unidad se guarda normalizada', () => {
    const { normalizarRegistro } = require('../src/services/sessionLogs')
    assert.equal(normalizarRegistro({ name: 'Polea', setWeights: ['50'], unit: 'LB' }, 0).unit, 'lb')
    assert.equal(normalizarRegistro({ name: 'Polea', setWeights: ['50'], unit: 'stone' }, 0).unit, 'kg')
    assert.equal(normalizarRegistro({ name: 'Polea', setWeights: ['50'] }, 0).unit, 'kg')
})
