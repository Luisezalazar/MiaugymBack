/*
  Tests del registro de peso con fotos.

  Cloudinary se reemplaza por un falso: los tests no suben nada a la cuenta
  real, y ademas permite simular que una subida falla, que es justo el caso
  que generaba registros duplicados.
*/
const { test, describe, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')

// El falso tiene que estar puesto antes de cargar la app.
const cloud = require('../src/middleware/cloudinaryUploader')
const nube = { subidas: 0, borradas: [], fallarEnSubida: null }
cloud.uploadToCloudinary = async () => {
    nube.subidas++
    if (nube.fallarEnSubida === nube.subidas) throw new Error('Cloudinary caido (simulado)')
    return { secure_url: `https://res.cloudinary.com/demo/image/upload/v1/miauGym/goals/foto${nube.subidas}.jpg` }
}
cloud.borrarDeCloudinary = async (urls) => { nube.borradas.push(...urls) }

const { startServer, stopServer, createUser, resetDatabase, prisma } = require('./helpers')

let baseUrl

/** POST/PUT multipart con fotos falsas. */
const enviar = async (path, { method = 'POST', token, campos = {}, fotos = [] }) => {
    const form = new FormData()
    for (const [k, v] of Object.entries(campos)) form.append(k, v)
    for (const f of fotos) form.append('images', new Blob([f.bytes], { type: f.tipo }), f.nombre)
    const res = await fetch(baseUrl + path, {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
    })
    const text = await res.text()
    let body
    try { body = JSON.parse(text) } catch { body = text }
    return { status: res.status, body }
}

const foto = (nombre = 'a.jpg', bytes = 1024) =>
    ({ nombre, tipo: 'image/jpeg', bytes: new Uint8Array(bytes) })

describe('Registro de peso con fotos', () => {

    before(async () => {
        baseUrl = await startServer()
        await resetDatabase()
    })

    after(stopServer)

    beforeEach(() => {
        nube.subidas = 0
        nube.borradas = []
        nube.fallarEnSubida = null
    })

    test('sin login se rechaza ANTES de leer los archivos', async () => {
        /*
          Antes multer corria antes que authMiddleware: recibia y guardaba en
          memoria los archivos de cualquiera. Un archivo de mas de 8 MB
          distingue el orden: si multer corre primero responde 400 por el
          tamaño; si el login va primero, 401 sin mirar el archivo.
        */
        const r = await enviar('/goals/createGoal', {
            campos: { weight: '80', objective: 'bajar' },
            fotos: [foto('grande.jpg', 8 * 1024 * 1024 + 1)],
        })
        assert.equal(r.status, 401)
        assert.equal(nube.subidas, 0)
    })

    test('rechaza archivos que no son imagenes con 400', async () => {
        const { token } = await createUser('goal_tipo')
        const r = await enviar('/goals/createGoal', {
            token,
            campos: { weight: '80', objective: 'bajar' },
            fotos: [{ nombre: 'virus.exe', tipo: 'application/octet-stream', bytes: new Uint8Array(10) }],
        })
        assert.equal(r.status, 400)
        assert.equal(nube.subidas, 0)
    })

    test('rechaza fotos de mas de 8 MB con un mensaje claro', async () => {
        const { token } = await createUser('goal_peso')
        const r = await enviar('/goals/createGoal', {
            token,
            campos: { weight: '80', objective: 'bajar' },
            fotos: [foto('grande.jpg', 8 * 1024 * 1024 + 1)],
        })
        assert.equal(r.status, 400)
        assert.equal(r.body.code, 'LIMIT_FILE_SIZE')
        assert.equal(nube.subidas, 0)
    })

    test('rechaza mas de 5 fotos', async () => {
        const { token } = await createUser('goal_cant')
        const r = await enviar('/goals/createGoal', {
            token,
            campos: { weight: '80', objective: 'bajar' },
            fotos: Array.from({ length: 6 }, (_, i) => foto(`f${i}.jpg`)),
        })
        assert.equal(r.status, 400)
        assert.equal(r.body.code, 'LIMIT_FILE_COUNT')
    })

    test('si Cloudinary falla, NO queda un registro creado', async () => {
        /*
          El bug original: se creaba el registro, fallaba la subida y se
          respondia error. El usuario reintentaba y terminaba con dos.
        */
        const { token, id } = await createUser('goal_falla')
        nube.fallarEnSubida = 2  // la primera sube bien, la segunda falla

        const r = await enviar('/goals/createGoal', {
            token,
            campos: { weight: '80', objective: 'bajar' },
            fotos: [foto('a.jpg'), foto('b.jpg')],
        })

        assert.equal(r.status, 500)
        assert.equal(await prisma.goal.count({ where: { personId: id } }), 0)
        // La foto que si habia subido se limpia: no queda huerfana.
        assert.equal(nube.borradas.length, 1)
    })

    test('crea el registro con sus fotos', async () => {
        const { token } = await createUser('goal_ok')
        const r = await enviar('/goals/createGoal', {
            token,
            campos: { weight: '79.5', objective: 'bajar grasa' },
            fotos: [foto('a.jpg'), foto('b.jpg')],
        })
        assert.equal(r.status, 201)
        // Se guarda con coma, como se escribe aca, y como numero para el grafico.
        assert.equal(r.body.goal.weight, '79,5')
        assert.equal(r.body.goal.weightKg, 79.5)
        assert.equal(r.body.goal.images.length, 2)
        assert.ok(r.body.goal.images.every(i => i.id && i.url))
    })

    test('lista los registros del mas nuevo al mas viejo', async () => {
        const { token, id } = await createUser('goal_orden')
        // Fechas explicitas: crear seguido daria el mismo milisegundo.
        await prisma.goal.create({ data: { weight: '82', objective: 'a', date: new Date('2026-10-01'), personId: id } })
        await prisma.goal.create({ data: { weight: '78', objective: 'c', date: new Date('2026-12-01'), personId: id } })
        await prisma.goal.create({ data: { weight: '80', objective: 'b', date: new Date('2026-11-01'), personId: id } })

        const res = await fetch(baseUrl + '/goals/getPersonGoals', { headers: { Authorization: `Bearer ${token}` } })
        const goals = await res.json()
        assert.deepEqual(goals.map(g => g.weight), ['78', '80', '82'])
    })

    test('editar: borra de Cloudinary solo la foto quitada, y despues de guardar', async () => {
        const { token } = await createUser('goal_edit')
        const creado = await enviar('/goals/createGoal', {
            token,
            campos: { weight: '80', objective: 'bajar' },
            fotos: [foto('a.jpg'), foto('b.jpg')],
        })
        const [quitar, conservar] = creado.body.goal.images
        nube.borradas = []

        const r = await enviar(`/goals/updateGoal/${creado.body.goal.id}`, {
            method: 'PUT',
            token,
            campos: { weight: '78', objective: 'bajar', imagesToDelete: JSON.stringify([quitar.id]) },
            fotos: [foto('c.jpg')],
        })

        assert.equal(r.status, 200)
        assert.equal(r.body.weight, '78')
        const urls = r.body.images.map(i => i.url)
        assert.ok(urls.includes(conservar.url))
        assert.ok(!urls.includes(quitar.url))
        assert.equal(r.body.images.length, 2)
        assert.deepEqual(nube.borradas, [quitar.url])
    })

    test('editar con imagesToDelete invalido responde 400, no 500', async () => {
        const { token } = await createUser('goal_json')
        const creado = await enviar('/goals/createGoal', { token, campos: { weight: '80', objective: 'x' } })
        const r = await enviar(`/goals/updateGoal/${creado.body.goal.id}`, {
            method: 'PUT',
            token,
            campos: { weight: '80', objective: 'x', imagesToDelete: 'no es json' },
        })
        assert.equal(r.status, 400)
    })

    test('borrar el registro borra sus fotos de la tabla (cascade)', async () => {
        // Antes la relacion era SET NULL: las filas quedaban sin dueño.
        const { token } = await createUser('goal_cascade')
        const creado = await enviar('/goals/createGoal', {
            token,
            campos: { weight: '80', objective: 'x' },
            fotos: [foto('a.jpg'), foto('b.jpg')],
        })
        const ids = creado.body.goal.images.map(i => i.id)
        nube.borradas = []

        const res = await fetch(`${baseUrl}/goals/deleteGoal/${creado.body.goal.id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
        })

        assert.equal(res.status, 200)
        assert.equal(await prisma.goalImage.count({ where: { id: { in: ids } } }), 0)
        assert.equal(nube.borradas.length, 2)
    })

    test('el peso tiene que ser un numero; la nota es opcional', async () => {
        const { token } = await createUser('goal_numero')
        const texto = await enviar('/goals/createGoal', { token, campos: { weight: 'mucho' } })
        assert.equal(texto.status, 400)
        const sinNota = await enviar('/goals/createGoal', { token, campos: { weight: '78,5 kg' } })
        assert.equal(sinNota.status, 201)
        assert.equal(sinNota.body.goal.weightKg, 78.5)
        assert.equal(sinNota.body.goal.objective, '')
    })

    test('la meta es una sola por persona y se puede borrar', async () => {
        const { token } = await createUser('goal_meta')
        const pedir = (method, body) => fetch(baseUrl + `/goals/${method === 'GET' ? 'getTarget' : 'setTarget'}`, {
            method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: body && JSON.stringify(body),
        })
        assert.deepEqual(await (await pedir('GET')).json(), { targetWeight: null })
        assert.equal((await pedir('PUT', { targetWeight: '75,5' })).status, 200)
        assert.deepEqual(await (await pedir('GET')).json(), { targetWeight: 75.5 })
        assert.equal((await pedir('PUT', { targetWeight: 'abc' })).status, 400)
        assert.equal((await pedir('PUT', { targetWeight: null })).status, 200)
        assert.deepEqual(await (await pedir('GET')).json(), { targetWeight: null })
    })

    test('no se puede editar el registro de otro usuario', async () => {
        const duenio = await createUser('goal_duenio')
        const intruso = await createUser('goal_intruso')
        const creado = await enviar('/goals/createGoal', {
            token: duenio.token, campos: { weight: '80', objective: 'mio' },
        })

        const r = await enviar(`/goals/updateGoal/${creado.body.goal.id}`, {
            method: 'PUT', token: intruso.token, campos: { weight: '1', objective: 'robado' }, fotos: [foto()],
        })
        assert.equal(r.status, 404)
        // Y no se subio nada a nombre del intruso.
        assert.equal(nube.subidas, 0)
    })
})
