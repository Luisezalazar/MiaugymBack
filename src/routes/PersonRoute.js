const express = require('express')
const bcrypt = require('bcrypt')
const pkg = require('@prisma/client')
const authMiddleware = require('../middleware/authMiddleware')
// Como objeto del modulo: los tests reemplazan el borrado de fotos.
const cloud = require('../middleware/cloudinaryUploader')
//Call functions
const { PrismaClient } = pkg
const router = express.Router();
const prisma = new PrismaClient();

// Campos publicos de una persona: nunca se devuelve el hash de la password.
const PUBLIC_PERSON = { id: true, user: true, email: true }

/*
  Verifica que el :id de la URL sea el del propio usuario del token.
  Sin esto cualquier usuario logueado podia leer, modificar o borrar la
  cuenta de otro con solo cambiar el numero en la URL.
*/
const ensureSelf = (req, res) => {
    const id = parseInt(req.params.id)
    if (Number.isNaN(id)) {
        res.status(400).json({ error: "Invalid id" })
        return null
    }
    if (id !== req.user.id) {
        res.status(403).json({ error: "You can only manage your own account" })
        return null
    }
    return id
}

// Get by id // Read
router.get("/getPerson/:id", authMiddleware, async (req, res) => {
    try {
        const id = ensureSelf(req, res)
        if (id === null) return

        const getPersonById = await prisma.person.findUnique({
            where: { id },
            select: PUBLIC_PERSON
        })
        if (!getPersonById) { return res.status(404).json({ error: "There is no data" }) }
        res.json(getPersonById)
    } catch (error) {
        res.status(500).json({ error: "Error getting data", detail: error.message })
    }
})

/*
  Perfil de entrenamiento: lo que se pregunta al entrar por primera vez.
  onboardedAt null = la app tiene que mostrar el cuestionario.
*/
const PERFIL = {
    trainingDays: true,
    trainingWeekdays: true,
    fitnessGoal: true,
    experience: true,
    targetWeight: true,
    onboardedAt: true,
}
const OBJETIVOS = ['lose', 'muscle', 'strength', 'health']
const NIVELES = ['beginner', 'intermediate', 'advanced']

// "78,5" -> 78.5; fuera de 20-400 o no numerico -> null.
const kgValido = (valor) => {
    const n = Number(String(valor ?? '').trim().replace(',', '.'))
    return Number.isFinite(n) && n >= 20 && n <= 400 ? Math.round(n * 10) / 10 : null
}

const conPesoActual = async (personId, perfil) => {
    const ultimo = await prisma.goal.findFirst({
        where: { personId, weightKg: { not: null } },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        select: { weightKg: true },
    })
    return { ...perfil, currentWeight: ultimo?.weightKg ?? null }
}

router.get("/profile", authMiddleware, async (req, res) => {
    try {
        const perfil = await prisma.person.findUnique({ where: { id: req.user.id }, select: PERFIL })
        if (!perfil) return res.status(404).json({ error: "User not found" })
        res.json(await conPesoActual(req.user.id, perfil))
    } catch (error) {
        res.status(500).json({ error: "Error getting profile", detail: error.message })
    }
})

/*
  Guarda las respuestas. Todo es opcional: el que saltea el cuestionario
  manda { skip: true } y solo se marca como respondido.

  currentWeight crea un registro de peso (el mismo de la pantalla Peso) si es
  distinto del ultimo, asi el grafico arranca desde el primer dia.
*/
router.put("/profile", authMiddleware, async (req, res) => {
    try {
        const personId = req.user.id
        const b = req.body || {}
        const data = { onboardedAt: new Date() }

        if (!b.skip) {
            if (b.trainingDays !== undefined && b.trainingDays !== null) {
                const n = parseInt(b.trainingDays)
                if (!Number.isInteger(n) || n < 1 || n > 7) {
                    return res.status(400).json({ error: "trainingDays must be between 1 and 7" })
                }
                data.trainingDays = n
            }
            if (b.trainingWeekdays !== undefined) {
                if (!Array.isArray(b.trainingWeekdays)) {
                    return res.status(400).json({ error: "trainingWeekdays must be a list" })
                }
                const dias = [...new Set(b.trainingWeekdays.map(Number))]
                if (dias.some(d => !Number.isInteger(d) || d < 0 || d > 6)) {
                    return res.status(400).json({ error: "trainingWeekdays must be numbers from 0 to 6" })
                }
                data.trainingWeekdays = dias.sort((x, y) => x - y)
                // Si eligio dias fijos, la cantidad son esos dias.
                if (dias.length > 0) data.trainingDays = dias.length
            }
            if (b.fitnessGoal !== undefined) {
                if (b.fitnessGoal !== null && !OBJETIVOS.includes(b.fitnessGoal)) {
                    return res.status(400).json({ error: "Invalid fitnessGoal" })
                }
                data.fitnessGoal = b.fitnessGoal
            }
            if (b.experience !== undefined) {
                if (b.experience !== null && !NIVELES.includes(b.experience)) {
                    return res.status(400).json({ error: "Invalid experience" })
                }
                data.experience = b.experience
            }
            if (b.targetWeight !== undefined && b.targetWeight !== '') {
                const kg = b.targetWeight === null ? null : kgValido(b.targetWeight)
                if (kg === null && b.targetWeight !== null) {
                    return res.status(400).json({ error: "targetWeight must be a number between 20 and 400" })
                }
                data.targetWeight = kg
            }
        }

        let pesoActual = null
        if (!b.skip && b.currentWeight !== undefined && b.currentWeight !== null && b.currentWeight !== '') {
            pesoActual = kgValido(b.currentWeight)
            if (pesoActual === null) {
                return res.status(400).json({ error: "currentWeight must be a number between 20 and 400" })
            }
        }

        const perfil = await prisma.$transaction(async (tx) => {
            if (pesoActual !== null) {
                const ultimo = await tx.goal.findFirst({
                    where: { personId, weightKg: { not: null } },
                    orderBy: [{ date: 'desc' }, { id: 'desc' }],
                    select: { weightKg: true },
                })
                if (ultimo?.weightKg !== pesoActual) {
                    await tx.goal.create({
                        data: {
                            weight: String(pesoActual).replace('.', ','),
                            weightKg: pesoActual,
                            objective: '',
                            personId,
                        },
                    })
                }
            }
            return tx.person.update({ where: { id: personId }, data, select: PERFIL })
        })

        res.json(await conPesoActual(personId, perfil))
    } catch (error) {
        res.status(500).json({ error: "Error saving profile", detail: error.message })
    }
})

//Get by id The routine of the person
router.get("/getPersonRoutine", authMiddleware, async (req, res) => {
    try {
        const personId = req.user.id
        const getPersonId = await prisma.person.findUnique({
            where: { id: personId },
            include: { Routine: { orderBy: [{ position: 'asc' }, { id: 'asc' }], include: { routineExercise: {
                include: { exercise: { select: { slug: true, primaryMuscle: true, frameCount: true } } },
                orderBy: { order: 'asc' }
            } } } }
        })
        if (!getPersonId) { return res.status(404).json({ message: 'User not found' }) }


        res.json({ routines: getPersonId.Routine, nextRoutineId: getPersonId.nextRoutineId })

    } catch (error) {
        res.status(500).json({ error: "The person doesn't have a Routine", detail: error.message })
    }
})

//Update // by id
router.put("/updatePerson/:id", authMiddleware, async (req, res) => {
    try {
        const id = ensureSelf(req, res)
        if (id === null) return

        const { user, password, email } = req.body
        if (!user || !password || !email) {
            return res.status(400).json({ error: "All fields are required" })
        }
        const hashedPassword = await bcrypt.hash(password, 10);
        const updatePerson = await prisma.person.update({
            where: { id },
            data: {
                user,
                password: hashedPassword,
                email
            },
            select: PUBLIC_PERSON
        })
        res.json(updatePerson)
    } catch (error) {
        res.status(500).json({ error: "Error updating data", detail: error.message })
    }
})

/*
  Borrar la cuenta y TODOS sus datos.

  Pide la contraseña: con solo el token (un celular prestado y desbloqueado)
  no se puede borrar una cuenta.

  Antes fallaba con 409 apenas la persona tenia rutinas o registros de peso,
  porque esas relaciones no borran en cascada. Ahora se borra todo en una
  transaccion, y las fotos de Cloudinary al final.
*/
router.delete("/deletePerson/:id", authMiddleware, async (req, res) => {
    try {
        const id = ensureSelf(req, res)
        if (id === null) return

        const password = String(req.body?.password ?? '')
        if (!password) {
            return res.status(400).json({ error: "Password required", code: "passwordRequired" })
        }

        const person = await prisma.person.findUnique({ where: { id }, select: { password: true } })
        if (!person) return res.status(404).json({ error: "User not found" })
        if (!(await bcrypt.compare(password, person.password))) {
            return res.status(400).json({ error: "Wrong password", code: "wrongPassword" })
        }

        const fotos = await prisma.goalImage.findMany({
            where: { goal: { personId: id } },
            select: { url: true },
        })

        const borrada = await prisma.$transaction(async (tx) => {
            // Las fotos caen con el registro; los ejercicios, con la rutina;
            // los entrenamientos, con la persona.
            await tx.goal.deleteMany({ where: { personId: id } })
            await tx.routine.deleteMany({ where: { personId: id } })
            return tx.person.delete({ where: { id }, select: PUBLIC_PERSON })
        })

        await cloud.borrarDeCloudinary(fotos.map(f => f.url))
        res.json(borrada)
    } catch (error) {
        res.status(500).json({ error: "Error delete person", detail: error.message })
    }
})

module.exports = router;
