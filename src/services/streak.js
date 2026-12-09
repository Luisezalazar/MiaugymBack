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

/**
 * Racha actual y maxima a partir de los dias entrenados.
 *
 * @param {string[]} dias  Fechas "YYYY-MM-DD" unicas, de mas nueva a mas vieja.
 * @param {string}   hoy   Fecha local del usuario. Sin ella no se puede saber
 *                         si la racha sigue viva: el servidor esta en UTC.
 *
 * La racha sigue viva si el ultimo entrenamiento fue hoy o ayer: haber
 * entrenado ayer y todavia no hoy no deberia romperla.
 */
const calcularRachas = (dias, hoy) => {
    if (!Array.isArray(dias) || dias.length === 0) return { actual: 0, maxima: 0 }

    let actual = diasEntre(dias[0], hoy) <= 1 ? 1 : 0

    if (actual === 1) {
        for (let i = 1; i < dias.length; i++) {
            if (diasEntre(dias[i], dias[i - 1]) === 1) actual++
            else break
        }
    }

    let maxima = 1
    let corriendo = 1
    for (let i = 1; i < dias.length; i++) {
        if (diasEntre(dias[i], dias[i - 1]) === 1) corriendo++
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
    calcularRachas,
    calcularPuntos,
    PUNTOS_POR_SESION,
    PUNTOS_POR_SERIE,
    PUNTOS_POR_DIA_DE_RACHA,
}
