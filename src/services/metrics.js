/*
  Volumen y records personales.

  Funciones puras sobre los registros de una sesion: se prueban sin base de
  datos y mantienen el router limpio.
*/

/**
 * Peso de un registro como numero, o null si no es medible.
 *
 * El peso es texto libre: conviven "70", "7,5", "corporal" y "banda roja".
 * Lo que no se puede medir queda fuera del volumen en vez de contar como 0,
 * que distorsionaria la comparacion entre sesiones.
 */
const pesoNumerico = (weight) => {
    const n = Number(String(weight ?? '').replace(',', '.').trim())
    return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Repeticiones como numero. El campo admite rangos ("8-10") y textos
 * ("al fallo"); de un rango se toma el extremo bajo, que es el conservador.
 */
const repsNumericas = (repetitions) => {
    const m = String(repetitions ?? '').match(/\d+/)
    return m ? parseInt(m[0], 10) : null
}

/**
 * Volumen de un registro: peso x series completadas x repeticiones.
 *
 * Es la medida estandar de carga de trabajo. Devuelve 0 cuando el peso no es
 * medible (peso corporal, bandas): no se puede inventar un numero.
 */
const volumenDeRegistro = (log) => {
    const reps = repsNumericas(log.repetitions)
    if (reps === null) return 0

    /*
      Con peso por serie se suma cada una: 60 + 60 + 62,5 no es lo mismo que
      62,5 x 3. Las series no medibles ("corporal") suman cero.
    */
    if (Array.isArray(log.setWeights) && log.setWeights.length > 0) {
        const total = log.setWeights.reduce((acc, w) => acc + (pesoNumerico(w) ?? 0), 0)
        return total * reps
    }

    const peso = pesoNumerico(log.weight)
    if (peso === null) return 0
    return peso * (log.completedSets || 0) * reps
}

/** Volumen total de una sesion. */
const volumenDeSesion = (logs = []) =>
    logs.reduce((total, l) => total + volumenDeRegistro(l), 0)

/**
 * Volumen agrupado por musculo primario.
 *
 * Sirve para ver si se esta descuidando un grupo. Necesita el musculo de cada
 * registro, que viene del catalogo: los ejercicios escritos a mano quedan
 * bajo "Sin clasificar" en vez de desaparecer del total.
 */
const volumenPorMusculo = (logs = []) => {
    const porMusculo = {}
    for (const l of logs) {
        const musculo = l.exercise?.primaryMuscle || null
        const clave = musculo || '__sin_clasificar__'
        porMusculo[clave] = (porMusculo[clave] || 0) + volumenDeRegistro(l)
    }
    return porMusculo
}

/**
 * Mejor peso historico por ejercicio.
 *
 * Se agrupa por nombre porque conviven ejercicios del catalogo y escritos a
 * mano, y el nombre esta siempre. Solo cuentan los registros con al menos una
 * serie completada: anotar un peso sin hacerlo no es un record.
 */
const recordsPorEjercicio = (logs = []) => {
    const records = {}
    for (const l of logs) {
        const peso = pesoNumerico(l.weight)
        if (peso === null || (l.completedSets || 0) < 1) continue

        const actual = records[l.name]
        if (!actual || peso > actual.weight) {
            records[l.name] = {
                weight: peso,
                localDate: l.session?.localDate || l.localDate || null,
                completedSets: l.completedSets,
                repetitions: l.repetitions,
            }
        }
    }
    return records
}

module.exports = {
    pesoNumerico,
    repsNumericas,
    volumenDeRegistro,
    volumenDeSesion,
    volumenPorMusculo,
    recordsPorEjercicio,
}
