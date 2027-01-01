const express = require('express')
const pkg = require('@prisma/client')
const authMiddleware = require('../middleware/authMiddleware')
const { unidad } = require('../services/metrics')

// Call functions
const { PrismaClient } = pkg
const router = express.Router();
const prisma = new PrismaClient();

/*
  Revisa la rutina antes de tocar la base. Antes una serie vacia llegaba
  como NaN, Prisma la rechazaba y la creacion se quedaba sin respuesta: la
  app mostraba "Creando rutina..." para siempre. Devuelve el error o null.
*/
const errorDeRutina = (name, routineExercise, { alMenosUno = true } = {}) => {
    if (!String(name ?? '').trim()) return 'Routine name is required'
    if (!Array.isArray(routineExercise)) return 'routineExercise must be a list'
    if (alMenosUno && routineExercise.length === 0) return 'At least one exercise is required'
    for (const e of routineExercise) {
        if (!String(e?.name ?? '').trim()) return 'Every exercise needs a name'
        const series = parseInt(e.series)
        if (!Number.isInteger(series) || series < 1) return 'Series must be a whole number of at least 1'
    }
    return null
}

const EN_ORDEN = [{ position: 'asc' }, { id: 'asc' }]

/** Lugar para una rutina nueva: despues de todas las que ya tiene. */
const ultimaPosicion = async (personId) => {
    const { _max } = await prisma.routine.aggregate({ where: { personId }, _max: { position: true } })
    return (_max.position ?? -1) + 1
}

const MAX_BAJADAS = 4

/*
  Superserie o circuito (groupId) y drop set (drops). Lo que no viene queda
  undefined: Prisma no lo toca, y una app sin actualizar no lo borra.
*/
const tecnicas = (e) => ({
    groupId: e.groupId === undefined ? undefined : (parseInt(e.groupId) || null),
    drops: e.drops === undefined ? undefined : Math.min(MAX_BAJADAS, Math.max(0, parseInt(e.drops) || 0)),
})

// Post // Create
router.post("/createRoutine", authMiddleware, async (req, res) => {
    try {
        const { name, routineExercise, duration } = req.body
        const invalido = errorDeRutina(name, routineExercise)
        if (invalido) return res.status(400).json({ error: invalido })

        const personId = req.user.id

        /*
          Las plantillas de la guia mandan el slug del catalogo en vez del id
          (los ids cambian entre bases; el slug no). Se traduce aca.
        */
        const slugs = [...new Set(routineExercise.filter(e => !e.exerciseId && e.slug).map(e => String(e.slug)))]
        const idPorSlug = new Map()
        if (slugs.length > 0) {
            const encontrados = await prisma.exercise.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } })
            encontrados.forEach(x => idPorSlug.set(x.slug, x.id))
        }
        const idDe = (e) => e.exerciseId ? parseInt(e.exerciseId) : (idPorSlug.get(String(e.slug)) ?? null)

        //Create routine
        const routine = await prisma.routine.create({
            data: {
                name: name,
                person: { connect: { id: personId } },
                duration: duration,
                position: await ultimaPosicion(personId),
                routineExercise: {
                    create: routineExercise.map((e, index) => ({
                        name: e.name,
                        weight: e.weight,
                        series: parseInt(e.series),
                        repetitions: e.repetitions,
                        unit: unidad(e.unit),
                        order: index,
                        // Vinculo opcional al catalogo: null si el nombre se
                        // escribio a mano en vez de elegirse de la lista.
                        exerciseId: idDe(e),
                        ...tecnicas(e),
                    })),
                },
            },
            include: { routineExercise: {
                include: { exercise: { select: { slug: true, primaryMuscle: true, frameCount: true, equipment: true } } },
                orderBy: { order: 'asc' }
            }, person: { select: { id: true, user: true, email: true } } }
        })
        res.json(routine)
        console.log("Successfully")
    } catch (error) {
        console.error("Error creating routine: ", error)
        res.status(500).json({ error: "Error creating routine" })
    }

})

//Get all //  Read
// Antes estaba abierto y devolvia las rutinas de TODOS los usuarios.
// Ahora requiere token y solo lista las del propio usuario.
router.get("/getRoutine", authMiddleware, async (req, res) => {
    try {
        const getRoutine = await prisma.routine.findMany({
            where: { personId: req.user.id },
            orderBy: EN_ORDEN,
            include: { routineExercise: {
                include: { exercise: { select: { slug: true, primaryMuscle: true, frameCount: true, equipment: true } } },
                orderBy: { order: 'asc' }
            } }
        });
        // Antes aqui se logueaba `error`, que no existe en este scope.
        if (getRoutine.length === 0) { console.log('There is no data') }
        res.json(getRoutine)

    } catch (error) {
        res.status(500).json({ error: "Error getting data", detail: error.message })
    }
})

//Get by id // Read
router.get("/getRoutine/:id", authMiddleware, async (req, res) => {
    try {
        const id = parseInt(req.params.id)
        // findFirst con personId: si la rutina es de otro usuario, no aparece.
        const getRoutineId = await prisma.routine.findFirst({
            where: { id, personId: req.user.id },
            include: { routineExercise: {
                include: { exercise: { select: { slug: true, primaryMuscle: true, frameCount: true, equipment: true } } },
                orderBy: { order: 'asc' }
            } }
        })
        // Faltaba el return: se mandaba el 404 y despues el json, rompiendo
        // con ERR_HTTP_HEADERS_SENT.
        if (!getRoutineId) { return res.status(404).json({ error: "There is no data" }) }
        res.json(getRoutineId)

    } catch (error) {
        res.status(500).json({ error: "Error getting data", detail: error.message })
    }
})

/*
  Orden en que se entrenan las rutinas: { ids: [3, 1, 2] }. De aca sale cual
  toca despues de la ultima. Las propias que no vengan (creadas en otro
  dispositivo mientras tanto) quedan al final.
*/
router.put("/order", authMiddleware, async (req, res) => {
    try {
        const { ids } = req.body || {}
        if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: "ids must be a non-empty list" })

        const propias = (await prisma.routine.findMany({
            where: { personId: req.user.id }, orderBy: EN_ORDEN, select: { id: true },
        })).map(r => r.id)
        const pedidas = [...new Set(ids.map(Number))]
        if (pedidas.some(id => !propias.includes(id))) return res.status(404).json({ error: "Routine not found" })

        const orden = [...pedidas, ...propias.filter(id => !pedidas.includes(id))]
        await prisma.$transaction(orden.map((id, position) =>
            prisma.routine.update({ where: { id }, data: { position } })))
        res.json({ ids: orden })
    } catch (error) {
        console.error("Error ordering routines: ", error)
        res.status(500).json({ error: "Error ordering routines" })
    }
})

//Marcar la rutina que toca. Vale hasta terminar el proximo entrenamiento.
router.put("/next/:id", authMiddleware, async (req, res) => {
    try {
        const id = parseInt(req.params.id)
        const propia = Number.isInteger(id)
            && await prisma.routine.findFirst({ where: { id, personId: req.user.id }, select: { id: true } })
        if (!propia) return res.status(404).json({ error: "Routine not found" })

        await prisma.person.update({ where: { id: req.user.id }, data: { nextRoutineId: id }, select: { id: true } })
        res.json({ nextRoutineId: id })
    } catch (error) {
        console.error("Error setting next routine: ", error)
        res.status(500).json({ error: "Error setting next routine" })
    }
})

//Update
router.put("/updateRoutine/:id", authMiddleware, async (req, res) => {
    try {
        const { name, routineExercise, duration } = req.body
        const personId = req.user.id
        const routineId = parseInt(req.params.id)

        /*
          Control de propiedad. Antes el update apuntaba solo a { id: routineId }
          y ademas hacia `person: { connect: { id: personId } }`, asi que
          cualquier usuario logueado podia editar la rutina de otro Y quedarsela.
        */
        const owned = await prisma.routine.findFirst({
            where: { id: routineId, personId },
            include: { routineExercise: { select: { id: true } } },
        })
        if (!owned) {
            return res.status(404).json({ error: "Routine not found" })
        }
        const invalido = errorDeRutina(name, routineExercise, { alMenosUno: false })
        if (invalido) return res.status(400).json({ error: invalido })

        const datosDe = (e, index) => ({
            name: e.name,
            weight: e.weight,
            // El esquema pide Int y los inputs type="number" devuelven
            // string: sin parseInt, Prisma rechaza el update.
            series: parseInt(e.series),
            repetitions: e.repetitions,
            unit: unidad(e.unit),
            order: index,
            exerciseId: e.exerciseId ? parseInt(e.exerciseId) : null,
            ...tecnicas(e),
        })

        /*
          Los ejercicios que siguen conservan su id. Antes se borraban todos y
          se creaban de nuevo: un entrenamiento abierto creia que era otra
          rutina y seguia con el plan viejo (3 series en vez de 4).
        */
        const porBorrar = new Set(owned.routineExercise.map(e => e.id))
        const actualizar = []
        const crear = []
        routineExercise.forEach((e, index) => {
            // delete: un id repetido se guarda una vez y el resto son nuevos.
            if (porBorrar.delete(Number(e.id))) actualizar.push({ where: { id: Number(e.id) }, data: datosDe(e, index) })
            else crear.push(datosDe(e, index))
        })

        const [, updateRoutine] = await prisma.$transaction([
            prisma.routineExercise.deleteMany({ where: { routineId, id: { in: [...porBorrar] } } }),
            prisma.routine.update({
                where: { id: routineId },
                data: {
                    name,
                    duration: duration != null && duration !== '' ? parseInt(duration) : null,
                    routineExercise: { update: actualizar, create: crear },
                },
                include: { routineExercise: {
                    include: { exercise: { select: { slug: true, primaryMuscle: true, frameCount: true, equipment: true } } },
                    orderBy: { order: 'asc' }
                }, person: { select: { id: true, user: true, email: true } } },
            }),
        ])
        res.json(updateRoutine)

    } catch (error) {
        console.error("Error updating routine: ", error)
        res.status(500).json({ error: "Error updating routine", detail: error.message })
    }
})

/*
  Duplicar una rutina.

  Sirve para armar variantes ("Pecho A" / "Pecho B") sin volver a cargar todos
  los ejercicios. Copia el vinculo al catalogo y el orden; no copia el
  historial, que pertenece a la rutina original.
*/
router.post("/duplicateRoutine/:id", authMiddleware, async (req, res) => {
    try {
        const personId = req.user.id
        const original = await prisma.routine.findFirst({
            where: { id: parseInt(req.params.id), personId },
            include: { routineExercise: { orderBy: { order: 'asc' } } },
        })
        if (!original) return res.status(404).json({ error: "Routine not found" })

        const copia = await prisma.routine.create({
            data: {
                name: String(req.body?.name || `${original.name} (copia)`).slice(0, 200),
                duration: original.duration,
                position: await ultimaPosicion(personId),
                person: { connect: { id: personId } },
                routineExercise: {
                    create: original.routineExercise.map((e, index) => ({
                        name: e.name,
                        weight: e.weight,
                        series: e.series,
                        repetitions: e.repetitions,
                        unit: unidad(e.unit),
                        order: index,
                        exerciseId: e.exerciseId,
                        groupId: e.groupId,
                        drops: e.drops,
                    })),
                },
            },
            include: {
                routineExercise: {
                    include: { exercise: { select: { slug: true, primaryMuscle: true, frameCount: true, equipment: true } } },
                    orderBy: { order: 'asc' },
                },
            },
        })

        res.status(201).json(copia)
    } catch (error) {
        console.error("Error duplicating routine: ", error)
        res.status(500).json({ error: "Error duplicating routine", detail: error.message })
    }
})

//Delete Routine with Exercises
router.delete("/deleteRoutine/:id", authMiddleware, async (req, res) => {
    try {
        const routineId = parseInt(req.params.id)
        const personId = req.user.id

        const routine = await prisma.routine.findFirst({
            where: { id: routineId, personId }
        })

        if (!routine) {
            return res.status(404).json({ error: "Routine not found" })
        }

        const deletedRoutine = await prisma.routine.delete({
            where: { id: routineId }
        })
        res.json({ message: "Routine and its exercises deleted successfully", routine: deletedRoutine })

    } catch (error) {
        console.error("Error deleting routine: ", error)
        res.status(500).json({ error: "Error deleting routine" })
    }
})



module.exports = router

