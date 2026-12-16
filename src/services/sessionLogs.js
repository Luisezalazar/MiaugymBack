/*
  Normalizacion de los registros de ejercicio que manda el cliente.

  Antes esta logica estaba copiada en finishSession y en updateSession. Con el
  peso por serie dejaron de ser tres lineas, y dos copias se terminan
  desincronizando.
*/
const { pesoNumerico, unidad } = require('./metrics')

const MAX_SERIES = 50

/**
 * De todas las series, la de mas peso. Se devuelve el texto original ("62,5")
 * y no el numero, para conservar como lo escribio el usuario.
 * Si ninguna es medible ("corporal", "banda") se usa la primera.
 */
const serieMasPesada = (setWeights) => {
    let mejor = null
    let mejorPeso = -Infinity
    for (const w of setWeights) {
        const n = pesoNumerico(w)
        if (n !== null && n > mejorPeso) { mejor = w; mejorPeso = n }
    }
    return mejor ?? setWeights[0] ?? ''
}

/**
 * Convierte un registro del cliente en los datos de un ExerciseLog.
 *
 * Con `setWeights` (una entrada por serie HECHA), el servidor deriva:
 *   - completedSets = cantidad de series
 *   - weight        = la serie mas pesada
 * Asi los records, el grafico y el aviso de "la vez pasada", que leen
 * `weight`, siguen funcionando sin cambios y muestran la mejor serie.
 *
 * Sin `setWeights` (registros viejos o la cola offline de una version
 * anterior) se usa weight y completedSets tal cual vienen.
 */
const normalizarRegistro = (l, index) => {
    const setWeights = Array.isArray(l.setWeights)
        ? l.setWeights.slice(0, MAX_SERIES).map(w => String(w ?? '').trim().slice(0, 30))
        : []

    const base = {
        name: String(l.name || '').slice(0, 200),
        plannedSets: parseInt(l.plannedSets) || 0,
        repetitions: String(l.repetitions ?? ''),
        order: index,
        exerciseId: l.exerciseId ? parseInt(l.exerciseId) : null,
        // Solo "kg" o "lb": cualquier otro valor cae en kg.
        unit: unidad(l.unit),
    }

    if (setWeights.length > 0) {
        return {
            ...base,
            setWeights,
            completedSets: setWeights.length,
            weight: serieMasPesada(setWeights),
        }
    }

    return {
        ...base,
        setWeights: [],
        completedSets: Math.max(0, parseInt(l.completedSets) || 0),
        weight: String(l.weight ?? ''),
    }
}

module.exports = { normalizarRegistro, serieMasPesada, MAX_SERIES }
