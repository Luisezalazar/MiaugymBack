const express = require('express');
const pkg = require('@prisma/client');
const authMiddleware = require('../middleware/authMiddleware');
/*
  Se usa a traves del objeto del modulo (cloud.x) y no desestructurado: asi
  los tests pueden reemplazar la subida y no mandan fotos a Cloudinary.
*/
const cloud = require('../middleware/cloudinaryUploader');

const CARPETA = 'miauGym/goals'

/*
  Peso escrito -> kg. Acepta "78,5" y "78.5" (y "78,5 kg"); cualquier otra
  cosa es null. Antes el peso era texto libre y no se podia graficar.
*/
const pesoKg = (valor) => {
    const m = String(valor ?? '').trim().replace(',', '.').match(/^(\d{1,3}(?:\.\d{1,2})?)\s*(?:kg)?$/i)
    if (!m) return null
    const n = Number(m[1])
    return n >= 20 && n <= 400 ? n : null
}
const nota = (objective) => String(objective ?? '').trim().slice(0, 300)

/* Sube todos los archivos y devuelve sus URLs. Si uno falla, borra los que
   ya habian subido: o suben todos o ninguno. */
const subirTodas = async (archivos) => {
    const urls = []
    try {
        for (const archivo of archivos) {
            const r = await cloud.uploadToCloudinary(archivo.buffer, CARPETA)
            urls.push(r.secure_url)
        }
        return urls
    } catch (error) {
        await cloud.borrarDeCloudinary(urls)
        throw error
    }
}

//Call functions
const { PrismaClient } = pkg
const router = express.Router();
const prisma = new PrismaClient();

//Post //Create
/*
  authMiddleware va ANTES que la subida: si no, multer recibia y guardaba en
  memoria los archivos de cualquiera, logueado o no.

  Las fotos se suben antes de tocar la base. Antes se creaba el registro
  primero: si Cloudinary fallaba, el registro quedaba creado igual pero la
  respuesta era un error, y al reintentar el usuario terminaba con dos.
*/
router.post("/createGoal", authMiddleware, cloud.subirImagenes('images'), async (req, res) => {
    const { weight, objective } = req.body
    const kg = pesoKg(weight)
    if (kg === null) {
        return res.status(400).json({ error: "weight must be a number between 20 and 400", code: "badWeight" })
    }

    let urls = []
    try {
        urls = await subirTodas(req.files || [])

        const goal = await prisma.goal.create({
            data: {
                weight: String(kg).replace('.', ','),
                weightKg: kg,
                objective: nota(objective),
                person: { connect: { id: req.user.id } },
                images: { create: urls.map(url => ({ url })) },
            },
            include: { images: true },
        })

        return res.status(201).json({ message: "Goal created", goal })
    } catch (error) {
        // Si la base fallo despues de subir, las fotos quedarian huerfanas.
        await cloud.borrarDeCloudinary(urls)
        console.error("Error create goal", error)
        return res.status(500).json({ error: "Error create goal", detail: error.message })
    }
})

//Get all record with the person // Read

router.get("/getPersonGoals", authMiddleware, async (req, res) => {
    try {
        const personId = req.user.id
        const getPersonGoals = await prisma.person.findUnique({
            where: { id: personId },
            // Orden por fecha: el comparador necesita saber cual es el antes.
            include: { goals: { include: { images: { orderBy: { id: 'asc' } } }, orderBy: { date: 'desc' } } }
        })
        if (!getPersonGoals) { return res.status(404).json({ message: 'User not found' }) }
        res.json(getPersonGoals.goals)
    } catch (error) {
        res.status(500).json({ error: "Error getting data", detail: error.message })
    }
})


//Get by id
router.get("/getGoal/:id", authMiddleware, async (req, res) => {
    try {
        const id = parseInt(req.params.id)
        // findFirst acotado por personId: el goal de otro usuario no aparece.
        const getGoalsById = await prisma.goal.findFirst({
            where: { id, personId: req.user.id },
            include: {
                images: true,
            }
        })
        if (!getGoalsById) { return res.status(404).json({ error: "There is no data" }) }
        res.json(getGoalsById)
    } catch (error) {
        res.status(500).json({ error: "Error getting data", detail: error.message })
    }
})

//Update
/*
  Antes las subidas a Cloudinary ocurrian DENTRO de la transaccion, que por
  defecto vence a los 5 segundos: con varias fotos se cortaba a la mitad. Y
  las fotos viejas se borraban de Cloudinary antes de confirmar, asi que si
  la transaccion fallaba quedaban registros apuntando a imagenes inexistentes.

  Orden nuevo: subir -> transaccion solo con la base -> borrar las viejas.
*/
router.put("/updateGoal/:id", authMiddleware, cloud.subirImagenes('images'), async (req, res) => {
    const id = parseInt(req.params.id)
    const { weight, objective, imagesToDelete } = req.body


    let idsABorrar = []
    try {
        idsABorrar = imagesToDelete ? JSON.parse(imagesToDelete) : []
        if (!Array.isArray(idsABorrar)) throw new Error('not an array')
        idsABorrar = idsABorrar.map(n => parseInt(n)).filter(Number.isInteger)
    } catch {
        return res.status(400).json({ error: "imagesToDelete must be a JSON array of ids" })
    }

    // Control de propiedad: si no es tuyo, no existe.
    const owned = await prisma.goal.findFirst({ where: { id, personId: req.user.id } })
    if (!owned) {
        return res.status(404).json({ error: "Goal not found" })
    }
    // Despues del control de propiedad: el registro de otro no existe, sea
    // cual sea el peso que mandes.
    const kg = pesoKg(weight)
    if (kg === null) {
        return res.status(400).json({ error: "weight must be a number between 20 and 400", code: "badWeight" })
    }

    let nuevas = []
    try {
        nuevas = await subirTodas(req.files || [])

        const { actualizado, borradas } = await prisma.$transaction(async (tx) => {
            const borradas = idsABorrar.length
                ? await tx.goalImage.findMany({ where: { id: { in: idsABorrar }, goalId: id } })
                : []
            if (borradas.length) {
                await tx.goalImage.deleteMany({ where: { id: { in: borradas.map(b => b.id) } } })
            }
            if (nuevas.length) {
                await tx.goalImage.createMany({ data: nuevas.map(url => ({ url, goalId: id })) })
            }
            const actualizado = await tx.goal.update({
                where: { id },
                data: { weight: String(kg).replace('.', ','), weightKg: kg, objective: nota(objective) },
                include: { images: { orderBy: { id: 'asc' } } },
            })
            return { actualizado, borradas }
        })

        // Recien ahora, con la base confirmada, se borran las fotos viejas.
        await cloud.borrarDeCloudinary(borradas.map(b => b.url))
        res.json(actualizado)
    } catch (error) {
        await cloud.borrarDeCloudinary(nuevas)
        console.error("Error updating goal:", error)
        res.status(500).json({ error: "Error updating goal", detail: error.message })
    }
})


/*
  Peso objetivo: uno por persona. GET lo lee y PUT lo fija o lo borra
  (targetWeight null). Con la meta aparte, cada registro es solo el peso del
  dia y la app puede decir cuanto falta.
*/
router.get("/getTarget", authMiddleware, async (req, res) => {
    try {
        const p = await prisma.person.findUnique({ where: { id: req.user.id }, select: { targetWeight: true } })
        res.json({ targetWeight: p?.targetWeight ?? null })
    } catch (error) {
        res.status(500).json({ error: "Error getting target", detail: error.message })
    }
})

router.put("/setTarget", authMiddleware, async (req, res) => {
    try {
        const valor = req.body?.targetWeight
        const kg = valor === null || valor === '' ? null : pesoKg(valor)
        if (kg === null && !(valor === null || valor === '')) {
            return res.status(400).json({ error: "targetWeight must be a number between 20 and 400" })
        }
        const p = await prisma.person.update({
            where: { id: req.user.id },
            data: { targetWeight: kg },
            select: { targetWeight: true },
        })
        res.json(p)
    } catch (error) {
        res.status(500).json({ error: "Error setting target", detail: error.message })
    }
})

//Delete by id
router.delete("/deleteGoal/:id", authMiddleware, async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        // Acotado al dueño: antes cualquier usuario logueado podia borrar el
        // registro de otro, incluidas sus fotos en Cloudinary.
        const goal = await prisma.goal.findFirst({
            where: { id, personId: req.user.id },
            include: { images: true }
        });
        if (!goal) return res.status(404).json({ error: "Goal not found" });

        // Primero la base (las imagenes caen por cascada), despues Cloudinary:
        // si la base falla, las fotos siguen existiendo y nada queda roto.
        const deletedGoal = await prisma.goal.delete({ where: { id } });
        await cloud.borrarDeCloudinary(goal.images.map(i => i.url))

        res.json(deletedGoal);
    } catch (error) {
        res.status(500).json({ error: "Error deleting goal", detail: error.message });
    }
});


module.exports = router;
