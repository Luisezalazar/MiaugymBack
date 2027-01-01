const express = require('express')
const pkg = require('@prisma/client')
const authMiddleware = require('../middleware/authMiddleware')
const { calcularRachas, calcularPuntos, esDiaDeDescanso, cambiosActivos, diaSemana, diasEntre } = require('../services/streak')
const { volumenDeSesion, volumenPorMusculo, recordsPorEjercicio, resumenDeSesion } = require('../services/metrics')
const { terms } = require('../services/search')
const { normalizarRegistro } = require('../services/sessionLogs')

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

/*
  Resumen para la pantalla de cierre. Nunca lanza: a esta altura la sesion ya
  se guardo, y responder con error haria que la persona la guarde dos veces.
*/
const resumenSeguro = async (session) => {
    try {
        const previos = await prisma.exerciseLog.findMany({
            where: {
                name: { in: session.logs.map(l => l.name) },
                session: { personId: session.personId, id: { not: session.id } },
            },
            select: { name: true, weight: true, unit: true, completedSets: true, repetitions: true },
        })
        return resumenDeSesion(session.logs, previos)
    } catch (error) {
        console.error("Error building session summary: ", error)
        return null
    }
}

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
                    create: logs.map(normalizarRegistro),
                },
            },
            include: { logs: { orderBy: { order: 'asc' } } },
        })

        // Ya entreno: la rutina marcada a mano cumplio y vuelve a mandar el
        // orden. Si falla no se responde error: la sesion ya se guardo.
        await prisma.person.updateMany({ where: { id: personId }, data: { nextRoutineId: null } })
            .catch(e => console.error("Error clearing next routine: ", e))

        res.status(201).json({ ...session, summary: await resumenSeguro(session) })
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

        const [sessions, plan, cambios] = await Promise.all([
            prisma.workoutSession.findMany({
                where: { personId },
                select: { localDate: true, logs: { select: { completedSets: true } } },
                orderBy: { localDate: 'desc' },
            }),
            // Los dias de descanso que eligio no cortan la racha.
            prisma.person.findUnique({
                where: { id: personId },
                select: { trainingDays: true, trainingWeekdays: true },
            }),
            prisma.dayChange.findMany({
                where: { personId },
                select: { date: true, movedTo: true, missed: true, reason: true },
                orderBy: { date: 'asc' },
            }),
        ])

        // Varias sesiones en un mismo dia cuentan como un solo dia de racha.
        const dias = [...new Set(sessions.map(s => s.localDate))]
        const activos = cambiosActivos(cambios, plan, dias)
        const { actual, maxima } = calcularRachas(dias, hoy, plan, activos)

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
            hoyDescanso: esDiaDeDescanso(hoy, plan, activos),
            cambios: activos,
        })
    } catch (error) {
        res.status(500).json({ error: "Error getting stats", detail: error.message })
    }
})

// Fecha real: el formato solo deja pasar "2026-02-31".
const fechaValida = (v) => typeof v === 'string' && FECHA.test(v)
    && new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v

const MAX_DIAS_ENTRE = 14

/*
  Pasar un dia de entreno a otro, dejarlo libre (movedTo null) o anotar que se
  falto (missed, con un motivo opcional). Un cambio por dia: repetirlo lo
  reemplaza. No toca rutinas ni entrenamientos.
*/
router.put("/dayChange", authMiddleware, async (req, res) => {
    try {
        const personId = req.user.id
        const { date } = req.body || {}
        const missed = req.body?.missed === true
        const movedTo = missed ? null : req.body?.movedTo ?? null
        const reason = missed ? String(req.body?.reason ?? '').trim().slice(0, 200) || null : null

        if (!fechaValida(date) || (movedTo !== null && !fechaValida(movedTo))) {
            return res.status(400).json({ error: "date and movedTo must be YYYY-MM-DD strings" })
        }

        const [persona, cambios, entrenos] = await Promise.all([
            prisma.person.findUnique({
                where: { id: personId },
                select: { trainingDays: true, trainingWeekdays: true },
            }),
            prisma.dayChange.findMany({ where: { personId, date: { not: date } } }),
            prisma.workoutSession.findMany({ where: { personId }, select: { localDate: true } }),
        ])
        if (!persona) return res.status(404).json({ error: "User not found" })

        const dias = entrenos.map(s => s.localDate)
        if (dias.includes(date)) {
            return res.status(400).json({ error: "You already trained that day", code: "alreadyTrained" })
        }
        const activos = cambiosActivos(cambios, persona, dias)
        if (persona.trainingWeekdays.length > 0 && esDiaDeDescanso(date, persona, activos)) {
            return res.status(400).json({ error: "That is not a training day", code: "notTrainingDay" })
        }
        if (movedTo !== null) {
            if (movedTo === date || Math.abs(diasEntre(date, movedTo)) > MAX_DIAS_ENTRE) {
                return res.status(400).json({ error: "movedTo must be another day within two weeks", code: "badTarget" })
            }
            // Si ese dia ya habia que entrenar, no reemplaza a ninguno.
            const ocupado = persona.trainingWeekdays.includes(diaSemana(movedTo))
                || activos.some(c => c.date === movedTo || c.movedTo === movedTo)
            if (ocupado) {
                return res.status(400).json({ error: "That day is already taken", code: "badTarget" })
            }
        }

        const cambio = await prisma.dayChange.upsert({
            where: { personId_date: { personId, date } },
            create: { personId, date, movedTo, missed, reason },
            update: { movedTo, missed, reason },
            select: { date: true, movedTo: true, missed: true, reason: true },
        })
        res.json(cambio)
    } catch (error) {
        res.status(500).json({ error: "Error saving day change", detail: error.message })
    }
})

//Volver atras: el dia queda como estaba en el plan
router.delete("/dayChange/:date", authMiddleware, async (req, res) => {
    try {
        const { count } = await prisma.dayChange.deleteMany({
            where: { personId: req.user.id, date: String(req.params.date) },
        })
        if (count === 0) return res.status(404).json({ error: "There is no change for that day" })
        res.json({ deleted: true })
    } catch (error) {
        res.status(500).json({ error: "Error deleting day change", detail: error.message })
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
                setWeights: true,
                setReps: true,
                setDrops: true,
                unit: true,
                completedSets: true,
                plannedSets: true,
                repetitions: true,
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
                setWeights: l.setWeights,
                setReps: l.setReps,
                setDrops: l.setDrops,
                unit: l.unit,
                completedSets: l.completedSets,
                plannedSets: l.plannedSets,
                repetitions: l.repetitions,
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
                setWeights: true,
                setReps: true,
                setDrops: true,
                unit: true,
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
            setWeights: l.setWeights,
            setReps: l.setReps,
                setDrops: l.setDrops,
            unit: l.unit,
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

//Editar una sesion ya registrada (corregir pesos, series, la nota o la fecha)
router.put("/updateSession/:id", authMiddleware, async (req, res) => {
    try {
        const propia = await sesionPropia(req.params.id, req.user.id)
        if (!propia) return res.status(404).json({ error: "Session not found" })

        const { notes, logs, localDate } = req.body
        const data = {}
        if (notes !== undefined) data.notes = notes ? String(notes).slice(0, 1000) : null

        // La fecha se puede corregir (un entrenamiento cargado al dia
        // siguiente, por ejemplo). Mueve la racha, por eso se valida igual
        // que al crear.
        if (localDate !== undefined) {
            if (!FECHA.test(String(localDate))) {
                return res.status(400).json({ error: "localDate must be a YYYY-MM-DD string" })
            }
            data.localDate = String(localDate)
        }

        // Una lista vacia borraria todos los ejercicios: para eso esta
        // deleteSession.
        if (logs !== undefined && (!Array.isArray(logs) || logs.length === 0)) {
            return res.status(400).json({ error: "logs must be a non-empty array" })
        }

        /*
          Si vienen logs se reemplazan enteros: es un formulario de correccion,
          no un parche campo por campo, y asi no quedan filas huerfanas.
        */
        if (Array.isArray(logs)) {
            data.logs = {
                deleteMany: {},
                create: logs.map(normalizarRegistro),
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
                setWeights: true,
                setReps: true,
                setDrops: true,
                unit: true,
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
                .sort((a, b) => b.weightKg - a.weightKg),
            volumeByMuscle: musculos,
            totalVolume: Math.round(volumenDeSesion(logs)),
        })
    } catch (error) {
        res.status(500).json({ error: "Error getting records", detail: error.message })
    }
})

module.exports = router;
