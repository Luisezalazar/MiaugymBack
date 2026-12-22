/*
  Tests del cuestionario inicial (perfil de entrenamiento) y de las rutinas
  que se crean desde las plantillas de la guia (con slug en vez de id).
*/
const { test, describe, before, after } = require('node:test')
const assert = require('node:assert/strict')

const { api, startServer, stopServer, createUser, prisma } = require('./helpers')

describe('Perfil de entrenamiento', () => {
    let u

    before(async () => {
        await startServer()
        u = await createUser('perfil')
    })

    after(stopServer)

    test('una cuenta nueva no respondio el cuestionario', async () => {
        const r = await api('/person/profile', { token: u.token })
        assert.equal(r.status, 200)
        assert.equal(r.body.onboardedAt, null)
        assert.deepEqual(r.body.trainingWeekdays, [])
        assert.equal(r.body.currentWeight, null)
    })

    test('pide token', async () => {
        const r = await api('/person/profile')
        assert.equal(r.status, 401)
    })

    test('guarda dias, objetivo, nivel y pesos', async () => {
        const r = await api('/person/profile', {
            method: 'PUT', token: u.token,
            body: {
                trainingDays: 3,
                trainingWeekdays: [5, 1, 2, 3, 4, 1],
                fitnessGoal: 'muscle',
                experience: 'beginner',
                currentWeight: '80,5',
                targetWeight: '75',
            },
        })
        assert.equal(r.status, 200, JSON.stringify(r.body))
        assert.ok(r.body.onboardedAt)
        // Los dias fijos mandan sobre la cantidad, ordenados y sin repetir.
        assert.deepEqual(r.body.trainingWeekdays, [1, 2, 3, 4, 5])
        assert.equal(r.body.trainingDays, 5)
        assert.equal(r.body.fitnessGoal, 'muscle')
        assert.equal(r.body.targetWeight, 75)
        assert.equal(r.body.currentWeight, 80.5)

        const goals = await prisma.goal.findMany({ where: { personId: u.id } })
        assert.equal(goals.length, 1, 'el peso actual queda como primer registro')
    })

    test('volver a guardar el mismo peso no duplica el registro', async () => {
        await api('/person/profile', { method: 'PUT', token: u.token, body: { currentWeight: 80.5 } })
        const goals = await prisma.goal.findMany({ where: { personId: u.id } })
        assert.equal(goals.length, 1)
    })

    test('rechaza valores fuera de rango', async () => {
        const malos = [
            { trainingDays: 9 },
            { trainingWeekdays: [7] },
            { fitnessGoal: 'volar' },
            { experience: 'experto' },
            { currentWeight: '5' },
        ]
        for (const body of malos) {
            const r = await api('/person/profile', { method: 'PUT', token: u.token, body })
            assert.equal(r.status, 400, JSON.stringify(body))
        }
    })

    test('saltear solo marca el cuestionario como visto', async () => {
        const otro = await createUser('saltea')
        const r = await api('/person/profile', {
            method: 'PUT', token: otro.token, body: { skip: true, trainingDays: 4 },
        })
        assert.equal(r.status, 200)
        assert.ok(r.body.onboardedAt)
        assert.equal(r.body.trainingDays, null)
    })

    test('la racha respeta los dias de descanso elegidos', async () => {
        const otro = await createUser('descansa')
        // Lunes a viernes.
        await api('/person/profile', {
            method: 'PUT', token: otro.token, body: { trainingWeekdays: [1, 2, 3, 4, 5] },
        })
        // Jueves 17 y viernes 18; consultado el lunes 21 sin haber entrenado.
        for (const localDate of ['2026-12-17', '2026-12-18']) {
            await prisma.workoutSession.create({
                data: { personId: otro.id, routineName: 'x', localDate },
            })
        }
        const lunes = await api('/session/getStats?today=2026-12-21', { token: otro.token })
        assert.equal(lunes.body.rachaActual, 2)
        assert.equal(lunes.body.hoyDescanso, false)

        const domingo = await api('/session/getStats?today=2026-12-20', { token: otro.token })
        assert.equal(domingo.body.hoyDescanso, true)
    })

    test('una rutina con slug queda vinculada al catalogo', async () => {
        const ej = await prisma.exercise.findFirst({ select: { slug: true, id: true } })
        if (!ej) return // base de test sin catalogo: no hay que vincular
        const r = await api('/routine/createRoutine', {
            method: 'POST', token: u.token,
            body: {
                name: 'Plantilla',
                routineExercise: [
                    { name: 'De plantilla', slug: ej.slug, weight: '', series: 3, repetitions: '8-12' },
                    { name: 'Inventado', slug: 'no-existe', weight: '', series: 3, repetitions: '10' },
                ],
            },
        })
        assert.equal(r.status, 200, JSON.stringify(r.body))
        assert.equal(r.body.routineExercise[0].exerciseId, ej.id)
        assert.equal(r.body.routineExercise[1].exerciseId, null)
    })
})

describe('Borrar la cuenta', () => {
    before(startServer)
    after(stopServer)

    test('pide la contraseña y borra todo, incluidas rutinas y pesos', async () => {
        const u = await createUser('borrar')
        await api('/person/profile', { method: 'PUT', token: u.token, body: { currentWeight: 70 } })
        await api('/routine/createRoutine', {
            method: 'POST', token: u.token,
            body: { name: 'R', routineExercise: [{ name: 'X', weight: '', series: 3, repetitions: '10' }] },
        })
        await prisma.workoutSession.create({ data: { personId: u.id, routineName: 'R', localDate: '2026-12-20' } })

        const sinClave = await api(`/person/deletePerson/${u.id}`, { method: 'DELETE', token: u.token })
        assert.equal(sinClave.status, 400)

        const malaClave = await api(`/person/deletePerson/${u.id}`, {
            method: 'DELETE', token: u.token, body: { password: 'otra' },
        })
        assert.equal(malaClave.status, 400)
        assert.equal(malaClave.body.code, 'wrongPassword')

        const ok = await api(`/person/deletePerson/${u.id}`, {
            method: 'DELETE', token: u.token, body: { password: 'testpass123' },
        })
        assert.equal(ok.status, 200, JSON.stringify(ok.body))

        assert.equal(await prisma.person.count({ where: { id: u.id } }), 0)
        assert.equal(await prisma.goal.count({ where: { personId: u.id } }), 0)
        assert.equal(await prisma.routine.count({ where: { personId: u.id } }), 0)
        assert.equal(await prisma.workoutSession.count({ where: { personId: u.id } }), 0)
    })
})
