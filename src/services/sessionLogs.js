/*
  Normalizacion de los registros de ejercicio que manda el cliente.

  Antes esta logica estaba copiada en finishSession y en updateSession. Con el
  peso por serie dejaron de ser tres lineas, y dos copias se terminan
  desincronizando.
*/
const { pesoNumerico, unidad } = require('./metrics')

const MAX_SERIES = 50
const MAX_BAJADAS = 6

/* Bajadas de cada serie, alineadas con setWeights. undefined si no hubo. */
const normalizarBajadas = (setDrops, cantidad) => {
    if (!Array.isArray(setDrops)) return undefined
    const porSerie = Array.from({ length: cantidad }, (_, i) => (Array.isArray(setDrops[i]) ? setDrops[i] : [])
        .slice(0, MAX_BAJADAS)
        .map(d => ({ weight: String(d?.weight ?? '').trim().slice(0, 30), reps: String(d?.reps ?? '').trim().slice(0, 20) }))
        .filter(d => d.weight || d.reps))
    return porSerie.some(b => b.length > 0) ? porSerie : undefined
}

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
        /*
          Repeticiones de cada serie, alineadas con setWeights: si vienen de
          menos se completan con '' (= lo planeado) y si vienen de mas se
          cortan. Asi la serie 3 siempre tiene su peso y sus reps juntos.
        */
        const reps = Array.isArray(l.setReps) ? l.setReps : []
        const setReps = setWeights.map((_, i) => String(reps[i] ?? '').trim().slice(0, 20))
        return {
            ...base,
            setWeights,
            // Si no se anoto ninguna, se guarda vacio como los registros viejos.
            setReps: setReps.some(Boolean) ? setReps : [],
            setDrops: normalizarBajadas(l.setDrops, setWeights.length),
            completedSets: setWeights.length,
            weight: serieMasPesada(setWeights),
        }
    }

    return {
        ...base,
        setWeights: [],
        setReps: [],
        completedSets: Math.max(0, parseInt(l.completedSets) || 0),
        weight: String(l.weight ?? ''),
    }
}

module.exports = { normalizarRegistro, serieMasPesada, MAX_SERIES }
