const express = require('express')
const pkg = require('@prisma/client')
const authMiddleware = require('../middleware/authMiddleware')
const { terms } = require('../services/search')
const { indexar, buscar } = require('../services/ranking')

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

/*
  Indice de busqueda en memoria. El catalogo no lo edita nadie desde la app
  (cambia solo con el seed), asi que se arma una vez y se renueva cada tanto
  por si se reseedea con el servidor andando.
*/
const VIGENCIA_MS = 10 * 60 * 1000
let indice = null
let indiceDesde = 0

const obtenerIndice = async () => {
    if (indice && Date.now() - indiceDesde < VIGENCIA_MS) return indice
    const filas = await prisma.exercise.findMany({ select: { ...CATALOG_FIELDS, searchText: true } })
    indice = filas.map(indexar)
    indiceDesde = Date.now()
    return indice
}

// "Chest,Shoulders" -> ['Chest', 'Shoulders']. La figura del cuerpo agrupa
// musculos: tocar la espalda busca Back, Lats y Upper Back a la vez.
const listaDeMusculos = (muscle) =>
    String(muscle || '').split(',').map(m => m.trim()).filter(Boolean)

const sinTextoDeBusqueda = ({ searchText: _searchText, ...resto }) => resto

/*
  Listado con busqueda y filtros.

  Sin texto: filtro y orden alfabetico, como siempre. Con texto: orden por
  relevancia y, al final, ejercicios parecidos marcados con match: 'similar'
  (ver services/ranking.js). Los directos llevan match: 'direct'.
*/
router.get("/getExercises", authMiddleware, async (req, res) => {
    try {
        const { search, equipment, limit, lang } = req.query
        const musculos = listaDeMusculos(req.query.muscle)
        const tope = Math.min(parseInt(limit) || 100, 300)

        if (search && String(search).trim()) {
            const pasaFiltros = (e) =>
                (musculos.length === 0 || musculos.includes(e.primaryMuscle)) &&
                (!equipment || e.equipment === String(equipment))

            const { directos, parecidos } = buscar(await obtenerIndice(), String(search))
            const resultado = [
                ...directos.filter(pasaFiltros).map(e => ({ ...e, match: 'direct' })),
                ...parecidos.filter(pasaFiltros).map(e => ({ ...e, match: 'similar' })),
            ].slice(0, tope)

            return res.json(resultado.map(sinTextoDeBusqueda).map(conEtiquetas))
        }

        const where = {}
        if (musculos.length === 1) where.primaryMuscle = musculos[0]
        if (musculos.length > 1) where.primaryMuscle = { in: musculos }
        if (equipment) where.equipment = String(equipment)

        const exercises = await prisma.exercise.findMany({
            where,
            select: CATALOG_FIELDS,
            orderBy: lang === 'es' ? [{ nameEs: 'asc' }, { name: 'asc' }] : { name: 'asc' },
            take: tope,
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
