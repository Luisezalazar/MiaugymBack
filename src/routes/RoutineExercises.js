const express = require('express')
const pkg = require('@prisma/client')
const authMiddleware = require('../middleware/authMiddleware')
const { unidad } = require('../services/metrics')

//Call functions
const { PrismaClient } = pkg
const router = express.Router();
const prisma = new PrismaClient();

/*
  Un RoutineExercise no tiene dueño propio: pertenece a una Routine, y esa
  Routine tiene personId. Todo el control de acceso de este router pasa por ahi.

  Antes los cinco endpoints estaban ABIERTOS: sin token se podia listar, editar
  o borrar los ejercicios de cualquier usuario.
*/

// Devuelve la rutina si es del usuario del token; si no, null.
const findOwnedRoutine = (routineId, personId) =>
    prisma.routine.findFirst({ where: { id: routineId, personId } })

// Devuelve el ejercicio solo si su rutina es del usuario del token.
const findOwnedExercise = (id, personId) =>
    prisma.routineExercise.findFirst({
        where: { id, Routine: { personId } }
    })

//Post Create
router.post("/createRoutineExercise", authMiddleware, async (req, res) => {
    try {
        const { name, weight, series, repetitions, routineId } = req.body

        /*
          routineId es obligatorio en el esquema pero no se enviaba ni se
          guardaba, asi que este endpoint fallaba SIEMPRE en Prisma. Y como el
          catch solo hacia console.log sin responder, la peticion quedaba
          colgada hasta el timeout del cliente.
        */
        if (!name || !weight || !series || !repetitions || !routineId) {
            return res.status(400).json({ error: "Required fields are missing" })
        }

        const routine = await findOwnedRoutine(parseInt(routineId), req.user.id)
        if (!routine) {
            return res.status(404).json({ error: "Routine not found" })
        }

        // El orden nuevo va al final de la rutina.
        const count = await prisma.routineExercise.count({
            where: { routineId: routine.id }
        })

        const routineExercise = await prisma.routineExercise.create({
            data: {
                name,
                weight,
                series: parseInt(series),
                repetitions,
                routineId: routine.id,
                order: count
            }
        })
        res.status(201).json(routineExercise)
    } catch (error) {
        console.log("Error creating routineExercise", error)
        res.status(500).json({ error: "Error creating routine exercise", detail: error.message })
    }
})

//Get all // Read
router.get("/getRoutineExercise", authMiddleware, async (req, res) => {
    try {
        // Antes devolvia los ejercicios de todos los usuarios.
        const getRoutineExercise = await prisma.routineExercise.findMany({
            where: { Routine: { personId: req.user.id } }
        })
        if (getRoutineExercise.length === 0) { console.log("There is no data") }
        res.json(getRoutineExercise)
    } catch (error) {
        // Antes esta clave `error` duplicada pisaba el mensaje de arriba.
        res.status(500).json({ error: "Error getting data", detail: error.message })
    }
})

//Get by id // Read
router.get("/getRoutineExercise/:id", authMiddleware, async (req, res) => {
    try {
        const id = parseInt(req.params.id)
        const getRoutineExercise = await findOwnedExercise(id, req.user.id)
        if (!getRoutineExercise) { return res.status(404).json({ error: "There is no data" }) }
        res.json(getRoutineExercise)
    } catch (error) {
        res.status(500).json({ error: "Error getting data", detail: error.message })
    }
})

//Update // by id
router.put("/updateRoutineExercise/:id", authMiddleware, async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const { name, weight, series, repetitions } = req.body

        // Antes era `!name == null || ...`, que siempre da false: la validacion
        // no se disparaba nunca.
        if (!name || !weight || !series || !repetitions) {
            return res.status(400).json({ error: "All fields are required" })
        }

        const owned = await findOwnedExercise(id, req.user.id)
        if (!owned) { return res.status(404).json({ error: "There is no data" }) }

        const updateRoutineExercise = await prisma.routineExercise.update({
            where: { id },
            data: {
                name,
                weight,
                series: parseInt(series),
                repetitions
            }
        })
        res.json(updateRoutineExercise)
    } catch (error) {
        res.status(500).json({ error: "Error updating data", detail: error.message })
    }
})

/*
  Vincular (o desvincular) un ejercicio de la rutina con el catalogo.

  Un ejercicio escrito a mano no tiene ilustracion. Desde el entrenamiento se
  puede buscar su equivalente en el catalogo y vincularlo sin editar toda la
  rutina. Solo cambia el vinculo: el nombre, el peso y las series quedan como
  estaban. exerciseId null lo desvincula.
*/
router.patch("/linkExercise/:id", authMiddleware, async (req, res) => {
    try {
        const id = parseInt(req.params.id)
        const owned = await findOwnedExercise(id, req.user.id)
        if (!owned) { return res.status(404).json({ error: "There is no data" }) }

        const { exerciseId } = req.body
        let catalogo = null
        if (exerciseId != null) {
            catalogo = await prisma.exercise.findUnique({ where: { id: parseInt(exerciseId) } })
            if (!catalogo) { return res.status(400).json({ error: "Catalog exercise not found" }) }
        }

        const actualizado = await prisma.routineExercise.update({
            where: { id },
            data: { exerciseId: catalogo ? catalogo.id : null },
            include: { exercise: { select: { slug: true, primaryMuscle: true, frameCount: true, equipment: true } } },
        })
        res.json(actualizado)
    } catch (error) {
        res.status(500).json({ error: "Error linking exercise", detail: error.message })
    }
})

/*
  Cambia solo el peso planeado de un ejercicio de la rutina.

  Es lo que usa "Subir a 62,5 kg" mientras entrenas: la vez pasada pudiste
  mas, y aceptar la sugerencia actualiza el plan sin abrir el editor de la
  rutina. No toca series, repeticiones ni el vinculo al catalogo.
*/
router.patch("/updateWeight/:id", authMiddleware, async (req, res) => {
    try {
        const id = parseInt(req.params.id)
        const owned = await findOwnedExercise(id, req.user.id)
        if (!owned) { return res.status(404).json({ error: "There is no data" }) }

        const weight = String(req.body?.weight ?? '').trim()
        if (!/^\d+([.,]\d+)?$/.test(weight) || Number(weight.replace(',', '.')) <= 0) {
            return res.status(400).json({ error: "weight must be a positive number" })
        }

        const actualizado = await prisma.routineExercise.update({
            where: { id },
            data: { weight, ...(req.body?.unit ? { unit: unidad(req.body.unit) } : {}) },
            include: { exercise: { select: { slug: true, primaryMuscle: true, frameCount: true, equipment: true } } },
        })
        res.json(actualizado)
    } catch (error) {
        res.status(500).json({ error: "Error updating weight", detail: error.message })
    }
})

//Delete by id
router.delete("/deleteRoutineExercise/:id", authMiddleware, async (req, res) => {
    try {
        const id = parseInt(req.params.id)

        const owned = await findOwnedExercise(id, req.user.id)
        if (!owned) { return res.status(404).json({ error: "There is no data" }) }

        const deleteRoutineExercise = await prisma.routineExercise.delete({
            where: { id }
        })
        res.json(deleteRoutineExercise)
    } catch (error) {
        // Faltaba el return: se enviaban dos respuestas seguidas.
        if (error.code === "P2003") {
            return res.status(409).json({ error: "The exercise is linked to one or more Routines" })
        }
        res.status(500).json({ error: "Error delete Routine exercise", detail: error.message })
    }
})
module.exports = router;
