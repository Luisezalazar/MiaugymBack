/*
  Normalizacion para la busqueda de ejercicios.

  El catalogo viene en ingles, la app es bilingue y en el gimnasio cada cosa
  tiene tres nombres. Un `contains` sobre el nombre no alcanza: buscar
  "banco plano" no encuentra "Press de banca plano", porque banca != banco.

  La solucion es un campo precalculado por ejercicio con todo junto y
  normalizado: ambos idiomas, el musculo, el equipamiento y los sinonimos. La
  consulta se normaliza igual y se exige que TODAS las palabras aparezcan.
*/

const terms = require('../../prisma/data/terms-es.json')

/** Minusculas y sin acentos: "Bíceps" y "biceps" tienen que coincidir. */
const normalizar = (texto) =>
    String(texto || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')   // marcas diacriticas
        .replace(/[^a-z0-9\s]/g, ' ')      // guiones y apostrofes separan
        .replace(/\s+/g, ' ')
        .trim()

/**
 * Texto de busqueda de un ejercicio: nombre en ambos idiomas, musculo,
 * equipamiento y los sinonimos que correspondan.
 */
const construirTextoDeBusqueda = (ejercicio, nameEs) => {
    const partes = [
        ejercicio.name,
        nameEs,
        ejercicio.primaryMuscle,
        terms.muscles[ejercicio.primaryMuscle],
        ejercicio.equipment,
        terms.equipment[ejercicio.equipment],
        ...(ejercicio.secondaryMuscles || []),
        ...(ejercicio.secondaryMuscles || []).map(m => terms.muscles[m]),
    ]

    const base = normalizar(partes.filter(Boolean).join(' '))

    // Sinonimos: si el nombre ya normalizado contiene la clave, se suman.
    const extra = []
    for (const [clave, valores] of Object.entries(terms.synonyms)) {
        if (base.includes(normalizar(clave))) extra.push(...valores)
    }

    return normalizar([base, ...extra].join(' '))
}

/** Palabras de la consulta, ya normalizadas. Vacias se descartan. */
const palabrasDeConsulta = (consulta) =>
    normalizar(consulta).split(' ').filter(Boolean)

module.exports = { normalizar, construirTextoDeBusqueda, palabrasDeConsulta, terms }
