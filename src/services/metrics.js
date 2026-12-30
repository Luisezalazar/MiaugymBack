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

/*
  Unidades. Cada registro guarda la suya ("kg" o "lb") porque hay maquinas en
  libras. Todo lo que compara o suma pesos (volumen, records) pasa a kg: sumar
  60 kg con 60 lb como si fueran lo mismo da un volumen falso y un record que
  no existe.
*/
const LB_A_KG = 0.45359237

/** "lb", "lbs", "LB" -> "lb"; cualquier otra cosa (o nada) -> "kg". */
const unidad = (u) => (/^lbs?$/i.test(String(u ?? '').trim()) ? 'lb' : 'kg')

/** Peso en kg, o null si no es medible. */
const pesoEnKg = (weight, unit) => {
    const n = pesoNumerico(weight)
    if (n === null) return null
    return unidad(unit) === 'lb' ? n * LB_A_KG : n
}

/**
 * Repeticiones como numero. El campo admite rangos ("8-10") y textos
 * ("al fallo"); de un rango se toma el extremo bajo, que es el conservador.
 */
const repsNumericas = (repetitions) => {
    const m = String(repetitions ?? '').match(/\d+/)
    return m ? parseInt(m[0], 10) : null
}

/** Drop sets: lo levantado en las bajadas. Sin repeticiones anotadas no suma. */
const volumenDeBajadas = (log) => (Array.isArray(log.setDrops) ? log.setDrops.flat() : [])
    .reduce((acc, d) => acc + (pesoEnKg(d?.weight, log.unit) ?? 0) * (repsNumericas(d?.reps) ?? 0), 0)

/**
 * Volumen de un registro, en kg: peso x series completadas x repeticiones.
 *
 * Es la medida estandar de carga de trabajo. Devuelve 0 cuando el peso no es
 * medible (peso corporal, bandas): no se puede inventar un numero.
 */
const volumenDeRegistro = (log) => {
    const reps = repsNumericas(log.repetitions)

    /*
      Con peso por serie se suma cada una: 60 + 60 + 62,5 no es lo mismo que
      62,5 x 3. Las series no medibles ("corporal") suman cero.
      Cada serie usa sus repeticiones anotadas (60 x 10 + 60 x 8) y, si no se
      anotaron, las planeadas.
    */
    if (Array.isArray(log.setWeights) && log.setWeights.length > 0) {
        const anotadas = Array.isArray(log.setReps) ? log.setReps : []
        return log.setWeights.reduce((acc, w, i) => {
            const r = repsNumericas(anotadas[i]) ?? reps
            return acc + (r === null ? 0 : (pesoEnKg(w, log.unit) ?? 0) * r)
        }, 0) + volumenDeBajadas(log)
    }

    if (reps === null) return 0

    const peso = pesoEnKg(log.weight, log.unit)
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
 *
 * Se compara en kg, pero se devuelve el peso como se anoto (weight + unit):
 * si lo hiciste en una maquina en libras, el record dice "135 lb".
 */
const recordsPorEjercicio = (logs = []) => {
    const records = {}
    for (const l of logs) {
        const kg = pesoEnKg(l.weight, l.unit)
        if (kg === null || (l.completedSets || 0) < 1) continue

        const actual = records[l.name]
        if (!actual || kg > actual.weightKg) {
            records[l.name] = {
                weight: pesoNumerico(l.weight),
                unit: unidad(l.unit),
                weightKg: Math.round(kg * 10) / 10,
                localDate: l.session?.localDate || l.localDate || null,
                completedSets: l.completedSets,
                repetitions: l.repetitions,
            }
        }
    }
    return records
}

/**
 * Lo que se muestra al terminar un entrenamiento: volumen y records batidos.
 *
 * `previos` son los registros de las sesiones anteriores. La primera vez que
 * haces un ejercicio no cuenta como record: no habia nada que batir, y en el
 * primer entrenamiento lo serian todos.
 */
const resumenDeSesion = (logs = [], previos = []) => {
    const antes = recordsPorEjercicio(previos)
    const records = Object.entries(recordsPorEjercicio(logs))
        .filter(([name, r]) => antes[name] && r.weightKg > antes[name].weightKg)
        .map(([name, r]) => ({
            name,
            weight: r.weight,
            unit: r.unit,
            previous: { weight: antes[name].weight, unit: antes[name].unit },
        }))
    return { volume: Math.round(volumenDeSesion(logs)), records }
}

module.exports = {
    LB_A_KG,
    unidad,
    pesoEnKg,
    pesoNumerico,
    repsNumericas,
    volumenDeRegistro,
    volumenDeSesion,
    volumenPorMusculo,
    recordsPorEjercicio,
    resumenDeSesion,
}
