/*
  Catalogo por la API: busqueda con parecidos, filtro de varios musculos (lo
  usa la figura del cuerpo) y vincular un ejercicio escrito a mano.

  La base de test no tiene el catalogo: se cargan unos pocos ejercicios
  propios y se borran al final.
*/
const { test, describe, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { api, startServer, stopServer, createUser, resetDatabase, prisma } = require('./helpers')
const { construirTextoDeBusqueda } = require('../src/services/search')

const PREFIJO = 'test-cat-'
const EJERCICIOS = [
    { slug: 'bench', name: 'Bench Press', nameEs: 'Press de banca plano', equipment: 'Barbell', primaryMuscle: 'Chest' },
    { slug: 'db-bench', name: 'Dumbbell Bench Press', nameEs: 'Press de banca con mancuernas', equipment: 'Dumbbell', primaryMuscle: 'Chest' },
    { slug: 'incline', name: 'Incline Bench Press', nameEs: 'Press de banca inclinado', equipment: 'Barbell', primaryMuscle: 'Chest' },
    { slug: 'row', name: 'Barbell Row', nameEs: 'Remo con barra', equipment: 'Barbell', primaryMuscle: 'Back' },
    { slug: 'pulldown', name: 'Lat Pulldown', nameEs: 'Jalón al pecho', equipment: 'Cable', primaryMuscle: 'Lats' },
]

describe('Catalogo', () => {
    let ids = {}

    before(async () => {
        await startServer()
        await resetDatabase()
        await prisma.exercise.deleteMany({ where: { slug: { startsWith: PREFIJO } } })
        for (const e of EJERCICIOS) {
            const fila = {
                ...e,
                slug: PREFIJO + e.slug,
                exerciseType: 'weight_reps',
                secondaryMuscles: [],
            }
            const creado = await prisma.exercise.create({
                data: { ...fila, searchText: construirTextoDeBusqueda(fila, e.nameEs) },
            })
            ids[e.slug] = creado.id
        }
    })

    after(async () => {
        await prisma.routineExercise.deleteMany()
        await prisma.exercise.deleteMany({ where: { slug: { startsWith: PREFIJO } } })
        await stopServer()
    })

    test('la busqueda marca directos y parecidos', async () => {
        const { token } = await createUser('cat_busca')
        const r = await api('/exercise/getExercises?search=plano', { token })
        assert.equal(r.status, 200)
        const directos = r.body.filter(e => e.match === 'direct').map(e => e.nameEs)
        const parecidos = r.body.filter(e => e.match === 'similar').map(e => e.nameEs)
        assert.equal(directos[0], 'Press de banca plano')
        assert.ok(directos.includes('Press de banca con mancuernas'))
        assert.ok(parecidos.includes('Press de banca inclinado'))
        assert.ok(!r.body.some(e => 'searchText' in e), 'no expone el texto interno')
    })

    test('filtra por varios musculos a la vez', async () => {
        const { token } = await createUser('cat_musculos')
        const r = await api('/exercise/getExercises?muscle=Back,Lats', { token })
        const nuestros = r.body.filter(e => e.slug.startsWith(PREFIJO)).map(e => e.nameEs).sort()
        assert.deepEqual(nuestros, ['Jalón al pecho', 'Remo con barra'])
    })

    test('vincula un ejercicio escrito a mano con el catalogo', async () => {
        const { token } = await createUser('cat_vincula')
        const rutina = await api('/Routine/createRoutine', {
            method: 'POST', token,
            body: { name: 'Lunes', routineExercise: [{ name: 'Banco plano', weight: '60', series: 4, repetitions: '10', unit: 'lb' }] },
        })
        const ej = rutina.body.routineExercise[0]
        assert.equal(ej.exerciseId, null)
        assert.equal(ej.unit, 'lb')

        const r = await api(`/routineExercise/linkExercise/${ej.id}`, {
            method: 'PATCH', token, body: { exerciseId: ids.bench },
        })
        assert.equal(r.status, 200)
        assert.equal(r.body.exercise.slug, PREFIJO + 'bench')
        // Solo cambia el vinculo.
        assert.equal(r.body.name, 'Banco plano')
        assert.equal(r.body.weight, '60')

        const inexistente = await api(`/routineExercise/linkExercise/${ej.id}`, {
            method: 'PATCH', token, body: { exerciseId: 999999 },
        })
        assert.equal(inexistente.status, 400)
    })

    test('una rutina con series vacias responde 400 en vez de colgarse', async () => {
        const { token } = await createUser('cat_series')
        const sinSeries = await api('/Routine/createRoutine', {
            method: 'POST', token,
            body: { name: 'Jueves', routineExercise: [{ name: 'Sentadilla', weight: '', series: '', repetitions: '' }] },
        })
        assert.equal(sinSeries.status, 400)
        const sinNombre = await api('/Routine/createRoutine', {
            method: 'POST', token,
            body: { name: 'Jueves', routineExercise: [{ name: '  ', series: 3 }] },
        })
        assert.equal(sinNombre.status, 400)
    })

    test('actualizar el peso planeado desde el entrenamiento', async () => {
        const duenio = await createUser('cat_peso')
        const intruso = await createUser('cat_peso_intruso')
        const rutina = await api('/Routine/createRoutine', {
            method: 'POST', token: duenio.token,
            body: { name: 'Viernes', routineExercise: [{ name: 'Press', weight: '60', series: 4, repetitions: '8-10' }] },
        })
        const id = rutina.body.routineExercise[0].id

        const ok = await api(`/routineExercise/updateWeight/${id}`, { method: 'PATCH', token: duenio.token, body: { weight: '62,5' } })
        assert.equal(ok.status, 200)
        assert.equal(ok.body.weight, '62,5')
        assert.equal(ok.body.series, 4)

        const mal = await api(`/routineExercise/updateWeight/${id}`, { method: 'PATCH', token: duenio.token, body: { weight: 'mucho' } })
        assert.equal(mal.status, 400)
        const ajeno = await api(`/routineExercise/updateWeight/${id}`, { method: 'PATCH', token: intruso.token, body: { weight: '100' } })
        assert.equal(ajeno.status, 404)
    })

    test('no se puede vincular el ejercicio de la rutina de otro', async () => {
        const duenio = await createUser('cat_duenio')
        const intruso = await createUser('cat_intruso')
        const rutina = await api('/Routine/createRoutine', {
            method: 'POST', token: duenio.token,
            body: { name: 'Martes', routineExercise: [{ name: 'Remo', weight: '50', series: 3, repetitions: '10' }] },
        })
        const r = await api(`/routineExercise/linkExercise/${rutina.body.routineExercise[0].id}`, {
            method: 'PATCH', token: intruso.token, body: { exerciseId: ids.row },
        })
        assert.equal(r.status, 404)
    })
})
