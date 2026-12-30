/*
  Tests de integracion de las rutas de entrenamiento.

  Hasta ahora solo estaban probadas las funciones puras (rachas, volumen); el
  recorrido completo por la API no tenia ningun test.
*/
const { test, describe, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { api, startServer, stopServer, createUser, resetDatabase, prisma } = require('./helpers')

describe('Entrenamientos', () => {

    before(async () => {
        await startServer()
        await resetDatabase()
    })

    after(stopServer)

    test('guarda el peso de cada serie y deriva el resto', async () => {
        const { token } = await createUser('ses_series')
        const r = await api('/session/finishSession', {
            method: 'POST', token,
            body: {
                routineName: 'Lunes', localDate: '2026-12-14',
                logs: [{ name: 'Press de banca plano', setWeights: ['60', '60', '62,5'], plannedSets: 4, repetitions: '8' }],
            },
        })
        assert.equal(r.status, 201)
        const log = r.body.logs[0]
        assert.deepEqual(log.setWeights, ['60', '60', '62,5'])
        assert.equal(log.completedSets, 3)
        assert.equal(log.weight, '62,5')
    })

    test('"la vez pasada" devuelve las series', async () => {
        const { token } = await createUser('ses_ultima')
        await api('/session/finishSession', {
            method: 'POST', token,
            body: { localDate: '2026-12-10', logs: [{ name: 'Sentadilla', setWeights: ['80', '80'], repetitions: '5' }] },
        })
        await api('/session/finishSession', {
            method: 'POST', token,
            body: { localDate: '2026-12-13', logs: [{ name: 'Sentadilla', setWeights: ['85', '85', '90'], repetitions: '5' }] },
        })

        const r = await api('/session/getLastLogs', { token })
        assert.equal(r.status, 200)
        assert.deepEqual(r.body['Sentadilla'].setWeights, ['85', '85', '90'])
        assert.equal(r.body['Sentadilla'].localDate, '2026-12-13')
    })

    test('el record usa la mejor serie y el volumen suma serie por serie', async () => {
        const { token } = await createUser('ses_record')
        await api('/session/finishSession', {
            method: 'POST', token,
            body: { localDate: '2026-12-14', logs: [{ name: 'Peso muerto', setWeights: ['100', '110', '120'], repetitions: '5' }] },
        })
        const r = await api('/session/getRecords', { token })
        assert.equal(r.body.records[0].weight, 120)
        assert.equal(r.body.totalVolume, (100 + 110 + 120) * 5)
    })

    test('al guardar devuelve el volumen y los records batidos, solo contra lo propio', async () => {
        const yo = await createUser('ses_resumen')
        const otra = await createUser('ses_resumen_otra')
        const guardar = (token, localDate, peso) => api('/session/finishSession', {
            method: 'POST', token,
            body: { localDate, logs: [{ name: 'Press militar', setWeights: [peso, peso], repetitions: '10' }] },
        })
        await guardar(otra.token, '2026-12-01', '100')

        const primera = await guardar(yo.token, '2026-12-10', '40')
        assert.deepEqual(primera.body.summary, { volume: 800, records: [] })

        const igual = await guardar(yo.token, '2026-12-11', '40')
        assert.deepEqual(igual.body.summary.records, [])

        const mejor = await guardar(yo.token, '2026-12-12', '42,5')
        assert.deepEqual(mejor.body.summary, {
            volume: 850,
            records: [{ name: 'Press militar', weight: 42.5, unit: 'kg', previous: { weight: 40, unit: 'kg' } }],
        })
    })

    test('sigue aceptando el formato anterior sin series', async () => {
        const { token } = await createUser('ses_viejo')
        const r = await api('/session/finishSession', {
            method: 'POST', token,
            body: { localDate: '2026-12-14', logs: [{ name: 'Remo', weight: '50', completedSets: 3, plannedSets: 4, repetitions: '10' }] },
        })
        assert.equal(r.status, 201)
        assert.equal(r.body.logs[0].completedSets, 3)
        assert.deepEqual(r.body.logs[0].setWeights, [])
    })

    test('editar la sesion corrige el peso de una serie', async () => {
        const { token } = await createUser('ses_editar')
        const creada = await api('/session/finishSession', {
            method: 'POST', token,
            body: { localDate: '2026-12-14', logs: [{ name: 'Curl', setWeights: ['12', '12'], repetitions: '10' }] },
        })
        const r = await api(`/session/updateSession/${creada.body.id}`, {
            method: 'PUT', token,
            body: { logs: [{ name: 'Curl', setWeights: ['12', '14', '14'], repetitions: '10' }] },
        })
        assert.equal(r.status, 200)
        assert.deepEqual(r.body.logs[0].setWeights, ['12', '14', '14'])
        assert.equal(r.body.logs[0].weight, '14')
        assert.equal(r.body.logs[0].completedSets, 3)
    })

    test('no se puede editar la sesion de otro usuario', async () => {
        const duenio = await createUser('ses_duenio')
        const intruso = await createUser('ses_intruso')
        const creada = await api('/session/finishSession', {
            method: 'POST', token: duenio.token,
            body: { localDate: '2026-12-14', logs: [{ name: 'Curl', setWeights: ['12'], repetitions: '10' }] },
        })
        const r = await api(`/session/updateSession/${creada.body.id}`, {
            method: 'PUT', token: intruso.token, body: { notes: 'hackeado' },
        })
        assert.equal(r.status, 404)
    })

    test('editar cambia la fecha, la nota y las series sin tocar lo demas', async () => {
        const { token } = await createUser('ses_fecha')
        const creada = await api('/session/finishSession', {
            method: 'POST', token,
            body: {
                localDate: '2026-12-14', routineName: 'Lunes', notes: 'vieja',
                logs: [
                    { name: 'Press', setWeights: ['80', '80'], plannedSets: 3, repetitions: '8' },
                    { name: 'Remo', setWeights: ['50'], plannedSets: 3, repetitions: '10' },
                ],
            },
        })
        const r = await api(`/session/updateSession/${creada.body.id}`, {
            method: 'PUT', token,
            body: {
                localDate: '2026-12-13', notes: 'nueva',
                logs: [
                    { name: 'Press', setWeights: ['80', '82,5', '82,5'], plannedSets: 3, repetitions: '8' },
                    { name: 'Remo', setWeights: ['50', '50'], plannedSets: 3, repetitions: '10' },
                ],
            },
        })
        assert.equal(r.status, 200)
        assert.equal(r.body.localDate, '2026-12-13')
        assert.equal(r.body.notes, 'nueva')
        assert.equal(r.body.routineName, 'Lunes')
        assert.deepEqual(r.body.logs.map(l => l.name), ['Press', 'Remo'])
        assert.equal(r.body.logs[0].weight, '82,5')
        assert.equal(r.body.logs[1].completedSets, 2)

        // La racha se recalcula con la fecha nueva.
        const stats = await api('/session/getStats?today=2026-12-14', { token })
        assert.equal(stats.body.entrenoHoy, false)
        assert.equal(stats.body.rachaActual, 1)
    })

    test('editar rechaza una fecha invalida o una lista de ejercicios vacia', async () => {
        const { token } = await createUser('ses_invalida')
        const creada = await api('/session/finishSession', {
            method: 'POST', token,
            body: { localDate: '2026-12-14', logs: [{ name: 'Curl', setWeights: ['12'], repetitions: '10' }] },
        })
        const url = `/session/updateSession/${creada.body.id}`

        const malaFecha = await api(url, { method: 'PUT', token, body: { localDate: '14/12/2026' } })
        assert.equal(malaFecha.status, 400)

        const vacia = await api(url, { method: 'PUT', token, body: { logs: [] } })
        assert.equal(vacia.status, 400)

        // Nada de lo anterior la modifico.
        const sesiones = await api('/session/getSessions', { token })
        assert.equal(sesiones.body[0].localDate, '2026-12-14')
        assert.equal(sesiones.body[0].logs.length, 1)
    })
})

describe('Entrenamientos en libras', () => {
    before(async () => { await startServer() })
    after(stopServer)

    test('guarda la unidad y el record compara en kg', async () => {
        const { token } = await createUser('ses_libras')
        const guardar = (localDate, setWeights, unit) => api('/session/finishSession', {
            method: 'POST', token,
            body: { localDate, logs: [{ name: 'Polea', setWeights, unit, plannedSets: 3, repetitions: '10' }] },
        })
        const a = await guardar('2026-12-10', ['100', '100'], 'kg')
        assert.equal(a.body.logs[0].unit, 'kg')
        const b = await guardar('2026-12-12', ['200', '200'], 'lb')   // 90,7 kg
        assert.equal(b.body.logs[0].unit, 'lb')

        const ultimos = await api('/session/getLastLogs', { token })
        assert.equal(ultimos.body.Polea.unit, 'lb')

        const rec = await api('/session/getRecords', { token })
        const polea = rec.body.records.find(r => r.name === 'Polea')
        assert.equal(polea.weight, 100)
        assert.equal(polea.unit, 'kg')
    })
})

describe('Cambiar un dia de entreno por otro', () => {
    before(async () => { await startServer() })
    after(stopServer)

    // Lunes a viernes; entreno lun 14, mar 15, jue 17 y vie 18: falto el mie 16.
    const conSemana = async (label) => {
        const { token, id } = await createUser(label)
        await api('/person/profile', { method: 'PUT', token, body: { trainingWeekdays: [1, 2, 3, 4, 5] } })
        for (const localDate of ['2026-12-14', '2026-12-15', '2026-12-17', '2026-12-18']) {
            await entrenar(token, localDate)
        }
        return { token, id }
    }
    const entrenar = (token, localDate) => api('/session/finishSession', {
        method: 'POST', token,
        body: { localDate, logs: [{ name: 'Curl', setWeights: ['12'], repetitions: '10' }] },
    })
    const cambiar = (token, date, movedTo) => api('/session/dayChange', { method: 'PUT', token, body: { date, movedTo } })
    const stats = async (token, hoy) => (await api(`/session/getStats?today=${hoy}`, { token })).body

    test('pasar el miercoles al sabado recupera la racha y se puede deshacer', async () => {
        const { token } = await conSemana('dia_pasar')
        assert.equal((await stats(token, '2026-12-19')).rachaActual, 2)

        const r = await cambiar(token, '2026-12-16', '2026-12-19')
        assert.equal(r.status, 200)
        assert.deepEqual(r.body, { date: '2026-12-16', movedTo: '2026-12-19', missed: false, reason: null })

        const sabado = await stats(token, '2026-12-19')
        assert.equal(sabado.rachaActual, 4)
        assert.equal(sabado.hoyDescanso, false)
        assert.deepEqual(sabado.cambios, [{ date: '2026-12-16', movedTo: '2026-12-19', missed: false, reason: null }])

        await entrenar(token, '2026-12-19')
        assert.equal((await stats(token, '2026-12-20')).rachaActual, 5)

        assert.equal((await api('/session/dayChange/2026-12-16', { method: 'DELETE', token })).status, 200)
        assert.equal((await stats(token, '2026-12-20')).rachaActual, 3)
        assert.equal((await api('/session/dayChange/2026-12-16', { method: 'DELETE', token })).status, 404)
    })

    test('repetirlo lo reemplaza, y puede quedar libre', async () => {
        const { token } = await conSemana('dia_libre')
        await cambiar(token, '2026-12-16', '2026-12-19')
        assert.equal((await cambiar(token, '2026-12-16', null)).status, 200)
        const s = await stats(token, '2026-12-20')
        assert.equal(s.rachaActual, 4)
        assert.deepEqual(s.cambios, [{ date: '2026-12-16', movedTo: null, missed: false, reason: null }])
    })

    test('una falta con motivo queda anotada y corta la racha', async () => {
        const { token } = await conSemana('dia_falta')
        const falta = { date: '2026-12-16', missed: true, reason: '  sick ' }
        const r = await api('/session/dayChange', { method: 'PUT', token, body: falta })
        assert.equal(r.status, 200)
        assert.deepEqual(r.body, { date: '2026-12-16', movedTo: null, missed: true, reason: 'sick' })
        const s = await stats(token, '2026-12-20')
        assert.equal(s.rachaActual, 2, 'solo jueves y viernes')
        assert.deepEqual(s.cambios, [r.body])

        // Cambiarla por un dia libre borra la falta y el motivo.
        assert.deepEqual((await cambiar(token, '2026-12-16', null)).body, { date: '2026-12-16', movedTo: null, missed: false, reason: null })
        assert.equal((await stats(token, '2026-12-20')).rachaActual, 4)
    })

    test('rechaza lo que no es un cambio posible', async () => {
        const { token } = await conSemana('dia_invalido')
        const codigo = async (date, movedTo) => {
            const r = await cambiar(token, date, movedTo)
            assert.equal(r.status, 400)
            return r.body.code
        }
        assert.equal(await codigo('16/12/2026', null), undefined)
        assert.equal(await codigo('2026-02-31', null), undefined)
        assert.equal(await codigo('2026-12-16', 'sabado'), undefined)
        assert.equal(await codigo('2026-12-15', null), 'alreadyTrained')
        assert.equal(await codigo('2026-12-19', null), 'notTrainingDay')
        assert.equal(await codigo('2026-12-16', '2026-12-16'), 'badTarget')
        assert.equal(await codigo('2026-12-16', '2026-12-21'), 'badTarget', 'el lunes ya es de entreno')
        assert.equal(await codigo('2026-12-16', '2027-01-16'), 'badTarget')

        await cambiar(token, '2026-12-16', '2026-12-19')
        assert.equal(await codigo('2026-12-21', '2026-12-19'), 'badTarget', 'el sabado ya recibio otro dia')
    })

    test('cada uno ve y borra solo lo suyo, y se va con la cuenta', async () => {
        const ana = await conSemana('dia_ana')
        const beto = await conSemana('dia_beto')
        await cambiar(ana.token, '2026-12-16', null)
        assert.deepEqual((await stats(beto.token, '2026-12-19')).cambios, [])
        assert.equal((await api('/session/dayChange/2026-12-16', { method: 'DELETE', token: beto.token })).status, 404)
        assert.equal((await api('/session/dayChange', { method: 'PUT', body: { date: '2026-12-16' } })).status, 401)

        const baja = await api(`/person/deletePerson/${ana.id}`, { method: 'DELETE', token: ana.token, body: { password: 'testpass123' } })
        assert.equal(baja.status, 200)
        assert.equal(await prisma.dayChange.count({ where: { personId: ana.id } }), 0)
    })
})
