const express = require('express')
const pkg = require('@prisma/client')
const authMiddleware = require('../middleware/authMiddleware')
const { calcularRachas, calcularPuntos } = require('../services/streak')
const { volumenDeSesion, volumenPorMusculo, recordsPorEjercicio } = require('../services/metrics')
const { terms } = require('../services/search')

const { PrismaClient } = pkg
const router = express.Router();
const prisma = new PrismaClient();

/*
  Seguimiento de entrenamientos.

  Routine es el plan; WorkoutSession es lo que efectivamente se hizo. De contar
  sesiones salen la racha, los puntos y el calendario; de los ExerciseLog sale
  la progresion de peso de cada ejercicio.
*/

// "YYYY-MM-DD" valido. El cliente manda SU fecha local, no la del servidor.
const FECHA = /^\d{4}-\d{2}-\d{2}$/

//Registrar un entrenamiento terminado
router.post("/finishSession", authMiddleware, async (req, res) => {
    try {
        const personId = req.user.id
        const { routineId, localDate, startedAt, logs, notes } = req.body

        if (!localDate || !FECHA.test(localDate)) {
            return res.status(400).json({ error: "localDate must be a YYYY-MM-DD string" })
        }
        if (!Array.isArray(logs) || logs.length === 0) {
            return res.status(400).json({ error: "logs are required" })
        }

        /*
          La rutina se valida contra el dueño. Si no es suya (o ya no existe) la
          sesion igual se guarda, pero sin vinculo: el historial no se pierde
          porque borraste la rutina.
        */
        let routine = null
        if (routineId) {
            routine = await prisma.routine.findFirst({
                where: { id: parseInt(routineId), personId }
            })
        }

        const session = await prisma.workoutSession.create({
            data: {
                personId,
                routineId: routine ? routine.id : null,
                routineName: routine ? routine.name : (req.body.routineName || 'Entrenamiento'),
                localDate,
                notes: notes ? String(notes).slice(0, 1000) : null,
                startedAt: startedAt ? new Date(startedAt) : undefined,
                logs: {
                    create: logs.map((l, index) => ({
                        name: String(l.name || '').slice(0, 200),
                        weight: String(l.weight ?? ''),
                        completedSets: parseInt(l.completedSets) || 0,
                        plannedSets: parseInt(l.plannedSets) || 0,
                        repetitions: String(l.repetitions ?? ''),
                        order: index,
                        exerciseId: l.exerciseId ? parseInt(l.exerciseId) : null,
                    })),
                },
            },
            include: { logs: { orderBy: { order: 'asc' } } },
        })

        res.status(201).json(session)
    } catch (error) {
        console.error("Error finishing session: ", error)
        res.status(500).json({ error: "Error finishing session", detail: error.message })
    }
})

//Historial de sesiones, opcionalmente acotado por fechas (para el calendario)
router.get("/getSessions", authMiddleware, async (req, res) => {
    try {
        const { from, to, limit } = req.query

        const where = { personId: req.user.id }
        if (from || to) {
            where.localDate = {}
            if (from && FECHA.test(String(from))) where.localDate.gte = String(from)
            if (to && FECHA.test(String(to))) where.localDate.lte = String(to)
        }

        const sessions = await prisma.workoutSession.findMany({
            where,
            include: {
                logs: {
                    orderBy: { order: 'asc' },
                    include: { exercise: { select: { primaryMuscle: true, slug: true } } },
                },
            },
            orderBy: { localDate: 'desc' },
            take: Math.min(parseInt(limit) || 120, 400),
        })

        // El volumen se calcula aca y no en el front para que la definicion
        // sea una sola: peso x series x repeticiones.
        res.json(sessions.map(s => ({
            ...s,
            volume: Math.round(volumenDeSesion(s.logs)),
        })))
    } catch (error) {
        res.status(500).json({ error: "Error getting sessions", detail: error.message })
    }
})

//Racha, puntos y totales
router.get("/getStats", authMiddleware, async (req, res) => {
    try {
        const personId = req.user.id
        const hoy = String(req.query.today || '')

        if (!FECHA.test(hoy)) {
            // Sin la fecha local del usuario no se puede decidir si la racha
            // sigue viva: el servidor esta en UTC.
            return res.status(400).json({ error: "today must be a YYYY-MM-DD string" })
        }

        const sessions = await prisma.workoutSession.findMany({
            where: { personId },
            select: { localDate: true, logs: { select: { completedSets: true } } },
            orderBy: { localDate: 'desc' },
        })

        // Varias sesiones en un mismo dia cuentan como un solo dia de racha.
        const dias = [...new Set(sessions.map(s => s.localDate))]
        const { actual, maxima } = calcularRachas(dias, hoy)

        const series = sessions.reduce(
            (total, s) => total + s.logs.reduce((n, l) => n + l.completedSets, 0), 0)

        res.json({
            sesiones: sessions.length,
            diasEntrenados: dias.length,
            seriesTotales: series,
            rachaActual: actual,
            rachaMaxima: maxima,
            puntos: calcularPuntos({ sesiones: sessions.length, series, rachaMaxima: maxima }),
            entrenoHoy: dias[0] === hoy,
        })
    } catch (error) {
        res.status(500).json({ error: "Error getting stats", detail: error.message })
    }
})

/*
  Ultimo registro de cada ejercicio, para mostrar "la vez pasada hiciste 70 kg"
  mientras entrenas.

  Se agrupa por nombre y no por exerciseId porque conviven ejercicios del
  catalogo y escritos a mano, y el nombre esta siempre. Una sola consulta:
  pedir el historial ejercicio por ejercicio seria una peticion por fila.
*/
router.get("/getLastLogs", authMiddleware, async (req, res) => {
    try {
        const logs = await prisma.exerciseLog.findMany({
            where: { session: { personId: req.user.id } },
            select: {
                name: true,
                weight: true,
                completedSets: true,
                plannedSets: true,
                session: { select: { localDate: true } },
            },
            // El orden importa: distinct se queda con la PRIMERA fila de cada
            // nombre, asi que ordenar por fecha descendente da la mas reciente.
            orderBy: [{ session: { localDate: 'desc' } }, { id: 'desc' }],
            distinct: ['name'],
        })

        // Mapa nombre -> ultimo registro, que es como lo consume el front.
        const porNombre = {}
        for (const l of logs) {
            porNombre[l.name] = {
                weight: l.weight,
                completedSets: l.completedSets,
                plannedSets: l.plannedSets,
                localDate: l.session.localDate,
            }
        }

        res.json(porNombre)
    } catch (error) {
        res.status(500).json({ error: "Error getting last logs", detail: error.message })
    }
})

/*
  Progresion de un ejercicio.

  Se busca por exerciseId cuando viene del catalogo y por nombre cuando se
  escribio a mano, porque conviven las dos formas.
*/
router.get("/getExerciseHistory", authMiddleware, async (req, res) => {
    try {
        const { exerciseId, name, limit } = req.query

        if (!exerciseId && !name) {
            return res.status(400).json({ error: "exerciseId or name is required" })
        }

        const where = {
            session: { personId: req.user.id },
            ...(exerciseId ? { exerciseId: parseInt(exerciseId) } : { name: String(name) }),
        }

        const logs = await prisma.exerciseLog.findMany({
            where,
            select: {
                weight: true,
                completedSets: true,
                plannedSets: true,
                repetitions: true,
                session: { select: { localDate: true } },
            },
            orderBy: { session: { localDate: 'desc' } },
            take: Math.min(parseInt(limit) || 30, 100),
        })

        res.json(logs.map(l => ({
            localDate: l.session.localDate,
            weight: l.weight,
            completedSets: l.completedSets,
            plannedSets: l.plannedSets,
            repetitions: l.repetitions,
        })))
    } catch (error) {
        res.status(500).json({ error: "Error getting exercise history", detail: error.message })
    }
})

/*
  Control de propiedad de una sesion. Mismo patron que el resto de las rutas:
  si no es tuya, no existe.
*/
const sesionPropia = (id, personId) =>
    prisma.workoutSession.findFirst({ where: { id: parseInt(id), personId } })

//Editar una sesion ya registrada (corregir pesos, series o la nota)
router.put("/updateSession/:id", authMiddleware, async (req, res) => {
    try {
        const propia = await sesionPropia(req.params.id, req.user.id)
        if (!propia) return res.status(404).json({ error: "Session not found" })

        const { notes, logs } = req.body
        const data = {}
        if (notes !== undefined) data.notes = notes ? String(notes).slice(0, 1000) : null

        /*
          Si vienen logs se reemplazan enteros: es un formulario de correccion,
          no un parche campo por campo, y asi no quedan filas huerfanas.
        */
        if (Array.isArray(logs)) {
            data.logs = {
                deleteMany: {},
                create: logs.map((l, index) => ({
                    name: String(l.name || '').slice(0, 200),
                    weight: String(l.weight ?? ''),
                    completedSets: parseInt(l.completedSets) || 0,
                    plannedSets: parseInt(l.plannedSets) || 0,
                    repetitions: String(l.repetitions ?? ''),
                    order: index,
                    exerciseId: l.exerciseId ? parseInt(l.exerciseId) : null,
                })),
            }
        }

        const actualizada = await prisma.workoutSession.update({
            where: { id: propia.id },
            data,
            include: { logs: { orderBy: { order: 'asc' } } },
        })

        res.json(actualizada)
    } catch (error) {
        res.status(500).json({ error: "Error updating session", detail: error.message })
    }
})

//Borrar una sesion mal cargada
router.delete("/deleteSession/:id", authMiddleware, async (req, res) => {
    try {
        const propia = await sesionPropia(req.params.id, req.user.id)
        if (!propia) return res.status(404).json({ error: "Session not found" })

        // Los ExerciseLog caen por cascada (onDelete: Cascade en el esquema).
        await prisma.workoutSession.delete({ where: { id: propia.id } })
        res.json({ message: "Session deleted", id: propia.id })
    } catch (error) {
        res.status(500).json({ error: "Error deleting session", detail: error.message })
    }
})

/*
  Records personales y volumen por musculo.

  Se calcula sobre todo el historial del usuario: son pocas filas por persona
  y asi el front no tiene que paginar ni recalcular.
*/
router.get("/getRecords", authMiddleware, async (req, res) => {
    try {
        const logs = await prisma.exerciseLog.findMany({
            where: { session: { personId: req.user.id } },
            select: {
                name: true,
                weight: true,
                completedSets: true,
                repetitions: true,
                session: { select: { localDate: true } },
                exercise: { select: { primaryMuscle: true, nameEs: true, slug: true } },
            },
        })

        const records = recordsPorEjercicio(logs)
        const porMusculo = volumenPorMusculo(logs)

        // Etiqueta en español del musculo, del mismo diccionario que la busqueda.
        const musculos = Object.entries(porMusculo)
            .map(([clave, volumen]) => ({
                muscle: clave === '__sin_clasificar__' ? null : clave,
                muscleEs: clave === '__sin_clasificar__' ? null : (terms.muscles[clave] || clave),
                volume: Math.round(volumen),
            }))
            .filter(m => m.volume > 0)
            .sort((a, b) => b.volume - a.volume)

        res.json({
            records: Object.entries(records)
                .map(([name, r]) => ({ name, ...r }))
                .sort((a, b) => b.weight - a.weight),
            volumeByMuscle: musculos,
            totalVolume: Math.round(volumenDeSesion(logs)),
        })
    } catch (error) {
        res.status(500).json({ error: "Error getting records", detail: error.message })
    }
})

module.exports = router;
