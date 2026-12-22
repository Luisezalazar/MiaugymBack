/*
  Tests de volumen y records.

  Funciones puras: se prueban sin base de datos. Los casos interesantes salen
  de que el peso y las repeticiones son texto libre.
*/
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')

const {
    pesoNumerico,
    repsNumericas,
    volumenDeRegistro,
    volumenDeSesion,
    volumenPorMusculo,
    recordsPorEjercicio,
    resumenDeSesion,
} = require('../src/services/metrics')

describe('pesoNumerico', () => {

    test('lee numeros con punto o coma', () => {
        assert.equal(pesoNumerico('70'), 70)
        assert.equal(pesoNumerico('7,5'), 7.5)
        assert.equal(pesoNumerico('7.5'), 7.5)
    })

    test('descarta lo que no se puede medir', () => {
        // El campo es texto libre: estos valores existen de verdad en la base.
        assert.equal(pesoNumerico('corporal'), null)
        assert.equal(pesoNumerico('banda roja'), null)
        assert.equal(pesoNumerico(''), null)
        assert.equal(pesoNumerico(null), null)
    })

    test('descarta el cero: no aporta volumen', () => {
        assert.equal(pesoNumerico('0'), null)
    })
})

describe('repsNumericas', () => {

    test('toma el extremo bajo de un rango', () => {
        // "8-10" es el formato habitual: se toma 8, el conservador.
        assert.equal(repsNumericas('8-10'), 8)
    })

    test('lee un numero suelto', () => {
        assert.equal(repsNumericas('12'), 12)
    })

    test('devuelve null si no hay numero', () => {
        assert.equal(repsNumericas('al fallo'), null)
    })
})

describe('volumenDeRegistro', () => {

    test('peso x series x repeticiones', () => {
        assert.equal(volumenDeRegistro({ weight: '60', completedSets: 4, repetitions: '10' }), 2400)
    })

    test('usa las reps anotadas de cada serie y, si falta alguna, las planeadas', () => {
        // 60x10 + 60x8 + 62,5x(8, del plan "8-10") = 600 + 480 + 500
        const v = volumenDeRegistro({
            setWeights: ['60', '60', '62,5'], setReps: ['10', '8', ''], repetitions: '8-10', unit: 'kg',
        })
        assert.equal(v, 1580)
    })

    test('con reps anotadas suma aunque el plan diga "al fallo"', () => {
        const v = volumenDeRegistro({ setWeights: ['20', '20'], setReps: ['12', '9'], repetitions: 'al fallo' })
        assert.equal(v, 420)
    })

    test('con rango usa el extremo bajo', () => {
        assert.equal(volumenDeRegistro({ weight: '60', completedSets: 4, repetitions: '8-10' }), 1920)
    })

    test('peso corporal no suma volumen en vez de contar como cero peso', () => {
        /*
          Devolver 0 es correcto: no se puede inventar cuanto pesa la persona.
          Lo importante es que no rompa ni ensucie el total con NaN.
        */
        const v = volumenDeRegistro({ weight: 'corporal', completedSets: 4, repetitions: '10' })
        assert.equal(v, 0)
        assert.ok(Number.isFinite(v))
    })

    test('series sin completar no suman', () => {
        assert.equal(volumenDeRegistro({ weight: '60', completedSets: 0, repetitions: '10' }), 0)
    })
})

describe('volumenDeSesion', () => {

    test('suma los registros medibles e ignora el resto', () => {
        const logs = [
            { weight: '60', completedSets: 4, repetitions: '10' },   // 2400
            { weight: 'corporal', completedSets: 3, repetitions: '12' }, // 0
            { weight: '20', completedSets: 3, repetitions: '12' },   // 720
        ]
        assert.equal(volumenDeSesion(logs), 3120)
    })

    test('una sesion vacia da cero', () => {
        assert.equal(volumenDeSesion([]), 0)
    })
})

describe('volumenPorMusculo', () => {

    test('agrupa por musculo primario', () => {
        const logs = [
            { weight: '60', completedSets: 4, repetitions: '10', exercise: { primaryMuscle: 'Chest' } },
            { weight: '40', completedSets: 4, repetitions: '10', exercise: { primaryMuscle: 'Chest' } },
            { weight: '80', completedSets: 3, repetitions: '10', exercise: { primaryMuscle: 'Back' } },
        ]
        const r = volumenPorMusculo(logs)
        assert.equal(r.Chest, 4000)
        assert.equal(r.Back, 2400)
    })

    test('los ejercicios escritos a mano no se pierden del total', () => {
        // Sin catalogo no hay musculo, pero el volumen tiene que seguir contando.
        const logs = [{ weight: '50', completedSets: 2, repetitions: '10', exercise: null }]
        const r = volumenPorMusculo(logs)
        assert.equal(r.__sin_clasificar__, 1000)
    })
})

describe('recordsPorEjercicio', () => {

    const log = (name, weight, localDate, completedSets = 4) =>
        ({ name, weight, completedSets, repetitions: '8', session: { localDate } })

    test('se queda con el peso mas alto', () => {
        const r = recordsPorEjercicio([
            log('Press de banca plano', '60', '2026-12-01'),
            log('Press de banca plano', '75', '2026-12-08'),
            log('Press de banca plano', '70', '2026-12-09'),
        ])
        assert.equal(r['Press de banca plano'].weight, 75)
        assert.equal(r['Press de banca plano'].localDate, '2026-12-08')
    })

    test('anotar un peso sin hacer ninguna serie no es un record', () => {
        const r = recordsPorEjercicio([
            log('Sentadilla', '100', '2026-12-09', 0),
            log('Sentadilla', '80', '2026-12-08', 3),
        ])
        assert.equal(r['Sentadilla'].weight, 80)
    })

    test('ignora los pesos no medibles', () => {
        const r = recordsPorEjercicio([log('Dominada', 'corporal', '2026-12-09')])
        assert.equal(r['Dominada'], undefined)
    })

    test('separa cada ejercicio', () => {
        const r = recordsPorEjercicio([
            log('Sentadilla', '100', '2026-12-09'),
            log('Peso muerto', '120', '2026-12-09'),
        ])
        assert.equal(r['Sentadilla'].weight, 100)
        assert.equal(r['Peso muerto'].weight, 120)
    })
})

describe('volumenDeRegistro con peso por serie', () => {

    test('suma serie por serie en vez de multiplicar por la mas pesada', () => {
        // (60 + 60 + 62,5) x 8 = 1460, no 62,5 x 3 x 8 = 1500
        const v = volumenDeRegistro({
            setWeights: ['60', '60', '62,5'], weight: '62,5', completedSets: 3, repetitions: '8',
        })
        assert.equal(v, 1460)
    })

    test('una serie no medible suma cero sin romper el total', () => {
        const v = volumenDeRegistro({ setWeights: ['20', 'corporal', '20'], repetitions: '10' })
        assert.equal(v, 400)
    })

    test('sin series usa la formula anterior (registros viejos)', () => {
        const v = volumenDeRegistro({ setWeights: [], weight: '60', completedSets: 4, repetitions: '10' })
        assert.equal(v, 2400)
    })
})

describe('Unidades (kg / lb)', () => {
    const { pesoEnKg, unidad, volumenDeRegistro, recordsPorEjercicio } = require('../src/services/metrics')

    test('convierte libras a kg y normaliza la unidad', () => {
        assert.equal(unidad('LBS'), 'lb')
        assert.equal(unidad('cualquiera'), 'kg')
        assert.equal(unidad(undefined), 'kg')
        assert.ok(Math.abs(pesoEnKg('100', 'lb') - 45.359237) < 1e-9)
        assert.equal(pesoEnKg('60', 'kg'), 60)
        assert.equal(pesoEnKg('corporal', 'lb'), null)
    })

    test('el volumen en libras se suma en kg', () => {
        const v = volumenDeRegistro({ setWeights: ['100', '100'], unit: 'lb', repetitions: '10' })
        assert.ok(Math.abs(v - 2 * 45.359237 * 10) < 1e-6)
    })

    test('el record compara en kg pero muestra la unidad original', () => {
        const r = recordsPorEjercicio([
            { name: 'Prensa', weight: '100', unit: 'kg', completedSets: 3 },
            { name: 'Prensa', weight: '200', unit: 'lb', completedSets: 3 },   // 90,7 kg: no supera
            { name: 'Polea', weight: '150', unit: 'lb', completedSets: 2 },
        ])
        assert.equal(r.Prensa.weight, 100)
        assert.equal(r.Prensa.unit, 'kg')
        assert.equal(r.Polea.weight, 150)
        assert.equal(r.Polea.unit, 'lb')
        assert.equal(r.Polea.weightKg, 68)
    })
})

describe('resumenDeSesion', () => {
    const log = (name, weight, extra = {}) => ({ name, weight, unit: 'kg', completedSets: 3, repetitions: '10', ...extra })

    test('marca el record y dice cuanto era antes', () => {
        const r = resumenDeSesion([log('Press', '62,5'), log('Remo', '50')], [log('Press', '60'), log('Press', '55'), log('Remo', '50')])
        assert.deepEqual(r.records, [{ name: 'Press', weight: 62.5, unit: 'kg', previous: { weight: 60, unit: 'kg' } }])
        assert.equal(r.volume, 62.5 * 30 + 50 * 30)
    })

    test('la primera vez de un ejercicio no es record', () => {
        assert.deepEqual(resumenDeSesion([log('Press', '60')], []).records, [])
        // Hecho antes sin peso medible: tampoco habia una marca que batir.
        assert.deepEqual(resumenDeSesion([log('Fondos', '5')], [log('Fondos', 'corporal')]).records, [])
    })

    test('compara en kg aunque cambie la unidad', () => {
        // 135 lb son 61,2 kg: bate 60 kg. 130 lb son 59 kg: no.
        assert.equal(resumenDeSesion([log('Press', '135', { unit: 'lb' })], [log('Press', '60')]).records.length, 1)
        assert.equal(resumenDeSesion([log('Press', '130', { unit: 'lb' })], [log('Press', '60')]).records.length, 0)
    })

    test('sin series hechas no hay record', () => {
        assert.deepEqual(resumenDeSesion([log('Press', '90', { completedSets: 0 })], [log('Press', '60')]).records, [])
    })
})
