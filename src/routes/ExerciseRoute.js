const express = require('express')
const pkg = require('@prisma/client')
const authMiddleware = require('../middleware/authMiddleware')
const { palabrasDeConsulta, terms } = require('../services/search')

const { PrismaClient } = pkg
const router = express.Router();
const prisma = new PrismaClient();

/*
  Catalogo de ejercicios (workout-guide, CC BY-SA 4.0).

  Es un catalogo comun, no datos de usuario: no hay nada que acotar por dueño,
  pero igual pide token para no dejar endpoints abiertos por defecto.
*/

// Campos que necesita el front. frameCount y slug alcanzan para armar
// las URLs de las 3 imagenes sin guardarlas en la base.
const CATALOG_FIELDS = {
    id: true,
    slug: true,
    name: true,
    nameEs: true,
    equipment: true,
    primaryMuscle: true,
    secondaryMuscles: true,
    exerciseType: true,
    isStretch: true,
    frameCount: true,
}

/*
  Agrega musculo y equipamiento en español. Son valores derivados del mismo
  diccionario que alimenta la busqueda, no columnas: por eso se mapean aca y
  no se guardan duplicados en la base.
*/
const conEtiquetas = (e) => ({
    ...e,
    primaryMuscleEs: terms.muscles[e.primaryMuscle] || e.primaryMuscle,
    equipmentEs: terms.equipment[e.equipment] || e.equipment,
})

//Listado con busqueda y filtros
router.get("/getExercises", authMiddleware, async (req, res) => {
    try {
        const { search, muscle, equipment, limit, lang } = req.query

        const where = {}
        if (search) {
            /*
              Se exige que TODAS las palabras aparezcan en searchText, que ya
              trae ambos idiomas, musculo, equipamiento y sinonimos, sin
              acentos. Asi "banco plano" encuentra "Press de banca plano" y
              "pecho" devuelve todo el grupo muscular.
            */
            const palabras = palabrasDeConsulta(search)
            if (palabras.length) {
                where.AND = palabras.map(p => ({
                    searchText: { contains: p },
                }))
            }
        }
        if (muscle) where.primaryMuscle = String(muscle)
        if (equipment) where.equipment = String(equipment)

        const exercises = await prisma.exercise.findMany({
            where,
            select: CATALOG_FIELDS,
            orderBy: lang === 'es' ? [{ nameEs: 'asc' }, { name: 'asc' }] : { name: 'asc' },
            take: Math.min(parseInt(limit) || 100, 300),
        })

        res.json(exercises.map(conEtiquetas))
    } catch (error) {
        res.status(500).json({ error: "Error getting exercises", detail: error.message })
    }
})

//Valores disponibles para armar los filtros del front
router.get("/getFilters", authMiddleware, async (req, res) => {
    try {
        const [muscles, equipment] = await Promise.all([
            prisma.exercise.groupBy({ by: ['primaryMuscle'], _count: true }),
            prisma.exercise.groupBy({ by: ['equipment'], _count: true }),
        ])

        // Las etiquetas en español salen de aca y no del front: un solo
        // diccionario, el mismo que alimenta la busqueda.
        res.json({
            muscles: muscles
                .map(m => ({
                    value: m.primaryMuscle,
                    label: m.primaryMuscle,
                    labelEs: terms.muscles[m.primaryMuscle] || m.primaryMuscle,
                    count: m._count,
                }))
                .sort((a, b) => b.count - a.count),
            equipment: equipment
                .map(e => ({
                    value: e.equipment,
                    label: e.equipment,
                    labelEs: terms.equipment[e.equipment] || e.equipment,
                    count: e._count,
                }))
                .sort((a, b) => b.count - a.count),
        })
    } catch (error) {
        res.status(500).json({ error: "Error getting filters", detail: error.message })
    }
})

//Detalle por slug
router.get("/getExercise/:slug", authMiddleware, async (req, res) => {
    try {
        const exercise = await prisma.exercise.findUnique({
            where: { slug: req.params.slug },
            select: CATALOG_FIELDS,
        })
        if (!exercise) { return res.status(404).json({ error: "Exercise not found" }) }
        res.json(conEtiquetas(exercise))
    } catch (error) {
        res.status(500).json({ error: "Error getting exercise", detail: error.message })
    }
})

module.exports = router;
