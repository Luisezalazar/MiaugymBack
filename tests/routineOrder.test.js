/* Orden de las rutinas y rutina marcada a mano como la que toca. */
const { test, describe, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { api, startServer, stopServer, createUser, resetDatabase } = require('./helpers')

const crear = async (token, name) => (await api('/routine/createRoutine', {
    method: 'POST', token,
    body: { name, routineExercise: [{ name: 'Remo', weight: '40', series: 3, repetitions: '10' }] },
})).body.id
const leer = async (token) => (await api('/person/getPersonRoutine', { token })).body
const idsDe = async (token) => (await leer(token)).routines.map(r => r.id)
const ordenar = (token, ids) => api('/routine/order', { method: 'PUT', token, body: { ids } })

describe('Orden de rutinas', () => {
    before(async () => { await startServer(); await resetDatabase() })
    after(stopServer)

    test('guarda el orden, y las nuevas y copias van al final', async () => {
        const { token } = await createUser('ord')
        const a = await crear(token, 'A'), b = await crear(token, 'B'), c = await crear(token, 'C')
        assert.deepEqual(await idsDe(token), [a, b, c])
        assert.equal((await ordenar(token, [c, a, b])).status, 200)
        assert.deepEqual(await idsDe(token), [c, a, b])

        const d = await crear(token, 'D')
        const copia = (await api(`/routine/duplicateRoutine/${a}`, { method: 'POST', token, body: {} })).body.id
        assert.deepEqual(await idsDe(token), [c, a, b, d, copia])

        // Las que no vienen quedan al final, en su orden.
        await ordenar(token, [b, a])
        assert.deepEqual(await idsDe(token), [b, a, c, d, copia])
        assert.equal((await ordenar(token, [])).status, 400)
    })

    test('la rutina marcada vale hasta terminar un entrenamiento', async () => {
        const { token } = await createUser('ord_next')
        const a = await crear(token, 'A')
        assert.equal((await leer(token)).nextRoutineId, null)
        assert.equal((await api(`/routine/next/${a}`, { method: 'PUT', token })).status, 200)
        assert.equal((await leer(token)).nextRoutineId, a)
        const r = await api('/session/finishSession', {
            method: 'POST', token,
            body: { routineId: a, localDate: '2027-01-01', logs: [{ name: 'Remo', setWeights: ['40'], repetitions: '10' }] },
        })
        assert.equal(r.status, 201)
        assert.equal((await leer(token)).nextRoutineId, null)
    })

    test('no se puede ordenar ni marcar una rutina ajena', async () => {
        const ana = await createUser('ord_ana'), beto = await createUser('ord_beto')
        const deAna = await crear(ana.token, 'Ana'), deBeto = await crear(beto.token, 'Beto')
        assert.equal((await ordenar(beto.token, [deBeto, deAna])).status, 404)
        assert.equal((await api(`/routine/next/${deAna}`, { method: 'PUT', token: beto.token })).status, 404)
        assert.equal((await api('/routine/next/abc', { method: 'PUT', token: beto.token })).status, 404)
    })
})
