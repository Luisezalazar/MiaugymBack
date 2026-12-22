/*
  Racha y puntos.

  Funciones puras, sin base de datos ni fechas del sistema: todo entra por
  parametro. Asi se pueden probar los casos de borde (cambio de mes, año
  bisiesto, horario de verano) sin montar escenarios en la base.
*/

/** Dias enteros entre dos fechas "YYYY-MM-DD". */
const diasEntre = (a, b) => {
    const [ay, am, ad] = a.split('-').map(Number)
    const [by, bm, bd] = b.split('-').map(Number)
    // Date.UTC y no new Date(): con horario de verano la diferencia local
    // puede dar 23 o 25 horas y redondear a un dia de mas o de menos.
    const ms = Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)
    return Math.round(ms / 86400000)
}

const sumarDias = (fecha, n) => {
    const [y, m, d] = fecha.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** Dia de la semana de una fecha "YYYY-MM-DD": 0 = domingo ... 6 = sabado. */
const diaSemana = (fecha) => {
    const [y, m, d] = fecha.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

const diasFijos = (plan) => [...new Set((plan?.trainingWeekdays || [])
    .filter(d => Number.isInteger(d) && d >= 0 && d <= 6))]

/*
  Cuantos dias seguidos de descanso se toleran sin dias fijos, segun cuantos
  dias por semana entrena. 5 dias -> 2 (el fin de semana), 3 -> 2 (lun-mie-vie),
  2 -> 3. Con 6 dias, uno; con 7, ninguno.
*/
const descansoMaximo = (diasPorSemana) => {
    if (diasPorSemana >= 7) return 0
    if (diasPorSemana === 6) return 1
    return Math.max(2, Math.ceil((7 - diasPorSemana) / diasPorSemana))
}

/**
 * Devuelve (a, b) => true si el hueco entre dos fechas (sin contarlas) son
 * solo dias de descanso, y la racha sigue.
 *
 * Antes la racha pedia dias corridos: quien entrena 5 dias y descansa el
 * finde la perdia todas las semanas. Ahora:
 *  - con dias fijos (lun, mar, jue...), el hueco no puede incluir ninguno;
 *  - sin dias fijos pero con dias por semana, se toleran N dias de descanso;
 *  - sin plan, como antes: dias corridos.
 */
const huecoDeDescanso = (plan) => {
    const fijos = diasFijos(plan)
    if (fijos.length > 0) {
        return (a, b) => {
            const hueco = diasEntre(a, b) - 1
            // Una semana entera sin entrenar siempre pisa un dia de entreno.
            if (hueco >= 7) return false
            for (let i = 1; i <= hueco; i++) {
                if (fijos.includes(diaSemana(sumarDias(a, i)))) return false
            }
            return true
        }
    }
    const n = Number(plan?.trainingDays)
    if (Number.isInteger(n) && n >= 1 && n <= 7) {
        const max = descansoMaximo(n)
        return (a, b) => diasEntre(a, b) - 1 <= max
    }
    return (a, b) => diasEntre(a, b) <= 1
}

/** Hoy es descanso si tiene dias fijos y hoy no es uno de ellos. */
const esDiaDeDescanso = (fecha, plan) => {
    const fijos = diasFijos(plan)
    return fijos.length > 0 && !fijos.includes(diaSemana(fecha))
}

/**
 * Racha actual y maxima a partir de los dias entrenados.
 *
 * @param {string[]} dias  Fechas "YYYY-MM-DD" unicas, de mas nueva a mas vieja.
 * @param {string}   hoy   Fecha local del usuario. Sin ella no se puede saber
 *                         si la racha sigue viva: el servidor esta en UTC.
 * @param {object}   plan  { trainingDays, trainingWeekdays } de la persona.
 *                         Opcional: sin plan cuentan solo los dias corridos.
 *
 * La racha cuenta dias entrenados. Sigue viva si entre el ultimo
 * entrenamiento y hoy solo hubo descanso: no haber entrenado todavia hoy no
 * deberia romperla.
 */
const calcularRachas = (dias, hoy, plan) => {
    if (!Array.isArray(dias) || dias.length === 0) return { actual: 0, maxima: 0 }

    const sigue = huecoDeDescanso(plan)

    let actual = diasEntre(dias[0], hoy) <= 0 || sigue(dias[0], hoy) ? 1 : 0

    if (actual === 1) {
        for (let i = 1; i < dias.length; i++) {
            if (sigue(dias[i], dias[i - 1])) actual++
            else break
        }
    }

    let maxima = 1
    let corriendo = 1
    for (let i = 1; i < dias.length; i++) {
        if (sigue(dias[i], dias[i - 1])) corriendo++
        else corriendo = 1
        if (corriendo > maxima) maxima = corriendo
    }

    return { actual, maxima: Math.max(maxima, actual) }
}

/*
  Puntos. Son decorativos: no desbloquean nada, solo dan una medida de
  constancia. La formula se mantiene simple a proposito, para poder explicarla
  en una linea en pantalla.
*/
const PUNTOS_POR_SESION = 10
const PUNTOS_POR_SERIE = 1
const PUNTOS_POR_DIA_DE_RACHA = 5

const calcularPuntos = ({ sesiones = 0, series = 0, rachaMaxima = 0 }) =>
    sesiones * PUNTOS_POR_SESION +
    series * PUNTOS_POR_SERIE +
    rachaMaxima * PUNTOS_POR_DIA_DE_RACHA

module.exports = {
    diasEntre,
    diaSemana,
    descansoMaximo,
    esDiaDeDescanso,
    calcularRachas,
    calcularPuntos,
    PUNTOS_POR_SESION,
    PUNTOS_POR_SERIE,
    PUNTOS_POR_DIA_DE_RACHA,
}
