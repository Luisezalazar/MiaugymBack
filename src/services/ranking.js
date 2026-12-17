/*
  Busqueda del catalogo con orden por relevancia y "parecidos".

  Antes la busqueda era un filtro: todas las palabras tenian que aparecer
  literales en searchText, y el resultado salia en orden alfabetico. Eso
  fallaba en tres casos que pasan todo el tiempo en el gimnasio:

    1. "plano" solo encontraba "Press de banca plano". El press con
       mancuernas o en maquina tambien es plano, pero el nombre no lo dice.
    2. Un error de tipeo ("pres de vanca") no encontraba nada.
    3. Lo mas parecido a lo que escribiste no salia primero.

  Ahora cada ejercicio recibe un puntaje por palabra (nombre exacto > inicio
  de palabra > resto del texto > parecido por tipeo) y, despues de los
  resultados directos, se agregan "parecidos": el mismo movimiento con otro
  equipo o angulo ("press de banca" con barra, mancuernas, maquina...).

  El catalogo son ~300 filas: se indexa en memoria y se puntua en JS. Una
  consulta asi en SQL necesitaria pg_trgm y mucho mas codigo.
*/
const { normalizar, terms, construirTextoDeBusqueda } = require('./search')

// Palabras que no aportan: "press DE banca", "curl CON barra".
const VACIAS = new Set([
    'de', 'del', 'la', 'el', 'los', 'las', 'con', 'en', 'a', 'al', 'y', 'o', 'para', 'por', 'sobre',
    'the', 'with', 'on', 'of', 'and', 'to', 'in',
])

/*
  Palabras que describen la VARIANTE (equipo, angulo, agarre, posicion) y no
  el movimiento. Se descartan al decidir que dos ejercicios son "el mismo
  movimiento": press de banca con barra y con mancuernas comparten
  "press" y "banca", que es lo que importa.
*/
const VARIANTE = new Set([
    'mancuerna', 'mancuernas', 'barra', 'maquina', 'polea', 'multipower', 'smith', 'banda', 'elastica',
    'pesa', 'rusa', 'kettlebell', 'disco', 'cable', 'dumbbell', 'barbell', 'machine', 'band', 'plate',
    'inclinado', 'inclinada', 'declinado', 'declinada', 'plano', 'plana', 'incline', 'decline', 'flat',
    'sentado', 'sentada', 'parado', 'parada', 'de', 'pie', 'acostado', 'seated', 'standing', 'lying',
    'agarre', 'abierto', 'abierta', 'cerrado', 'cerrada', 'cerrado', 'neutro', 'wide', 'close', 'grip',
    'una', 'un', 'mano', 'brazo', 'pierna', 'single', 'arm', 'leg', 'alterno', 'alternado', 'alternating',
    'peso', 'weighted', 'corporal', 'banded', 'resistance', 'assisted', 'asistida', 'asistido',
])

/*
  Partes del cuerpo. Tampoco son el movimiento: "empuje de cadera" y
  "abduccion de cadera" no se parecen aunque compartan "cadera".
*/
const CUERPO = new Set([
    'pecho', 'hombro', 'hombros', 'espalda', 'cadera', 'caderas', 'gluteo', 'gluteos', 'biceps', 'triceps',
    'cuadriceps', 'gemelo', 'gemelos', 'pantorrilla', 'abdominal', 'abdominales', 'core', 'lumbar', 'lumbares',
    'dorsal', 'dorsales', 'antebrazo', 'antebrazos', 'rodilla', 'rodillas', 'chest', 'shoulder', 'back', 'hip',
    'hips', 'glute', 'calf', 'knee', 'piernas', 'brazos', 'muneca', 'cuello', 'tobillo',
])

/*
  Plural a singular, lo justo para el gimnasio: "dominadas" -> "dominada",
  "flexiones" -> "flexion", "mancuernas" -> "mancuerna".
*/
const raiz = (p) => {
    if (p.length > 5 && /[^aeiou]es$/.test(p)) return p.slice(0, -2)
    if (p.length > 4 && p.endsWith('s')) return p.slice(0, -1)
    return p
}

/*
  Angulo implicito. En el gimnasio "plano" es el angulo por defecto, y el
  catalogo solo lo escribe a veces: "Press de banca plano" lo dice, "Press de
  banca con mancuernas" no. Un press o apertura de pecho sin "inclinado" ni
  "declinado" en el nombre es plano.
*/
const PECHO_CON_ANGULO = /\b(press|banca|bench|apertura|fly|cruce|contractor|pec)\b/
const ANGULO = /\b(inclin|declin|incline|decline)/

const palabras = (texto) => normalizar(texto).split(' ').filter(p => p && !VACIAS.has(p))

/** Distancia de edicion, cortando apenas supera `max` (no hace falta mas). */
// Los mas usados en un gimnasio: desempatan a favor de ellos.
const POPULARES = new Set([
    'bench-press', 'incline-bench-press', 'dumbbell-bench-press', 'squat', 'deadlift', 'romanian-deadlift',
    'overhead-press', 'barbell-row', 'seated-row', 'lat-pulldown', 'pull-up', 'dip', 'bicep-curl',
    'hammer-curl', 'tricep-pushdown', 'leg-press', 'leg-extension', 'lying-leg-curl', 'hip-thrust',
    'lateral-raise', 'standing-calf-raise', 'plank', 'crunch', 'push-up', 'walking-lunge',
    'bulgarian-split-squat', 'cable-fly', 'face-pull', 'incline-dumbbell-press', 'leg-curl', 'seated-leg-curl',
])
// "Plano" se suma solo a los press de pecho: no cuenta como palabra de mas.
const PLANO = new Set(['plano', 'plana', 'flat'])

const distancia = (a, b, max) => {
    if (Math.abs(a.length - b.length) > max) return max + 1
    let anterior = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
        const fila = [i]
        let minimo = i
        for (let j = 1; j <= b.length; j++) {
            const costo = a[i - 1] === b[j - 1] ? 0 : 1
            fila[j] = Math.min(anterior[j] + 1, fila[j - 1] + 1, anterior[j - 1] + costo)
            if (fila[j] < minimo) minimo = fila[j]
        }
        if (minimo > max) return max + 1
        anterior = fila
    }
    return anterior[b.length]
}

// Cuantos errores de tipeo se toleran segun el largo de la palabra.
const tolerancia = (p) => (p.length >= 7 ? 2 : p.length >= 4 ? 1 : 0)

/**
 * Indice en memoria de un ejercicio del catalogo.
 * Recibe la fila tal cual sale de la base (con nameEs y searchText).
 */
const indexar = (e) => {
    const nombre = new Set([...palabras(e.nameEs), ...palabras(e.name)])
    /*
      El texto se recalcula con el diccionario actual en vez de usar el
      searchText guardado: asi un sinonimo nuevo ("banco scott" -> curl
      predicador) funciona sin volver a cargar el catalogo en la base.
    */
    const texto = new Set(palabras(construirTextoDeBusqueda(e, e.nameEs)))
    for (const p of nombre) texto.add(p)

    const nombreNorm = normalizar(`${e.nameEs || ''} ${e.name}`)
    if (e.primaryMuscle === 'Chest' && PECHO_CON_ANGULO.test(nombreNorm) && !ANGULO.test(nombreNorm)) {
        for (const p of ['plano', 'plana', 'flat']) texto.add(p)
    }

    const movimiento = new Set([...nombre]
        .filter(p => !VARIANTE.has(p) && !CUERPO.has(p) && p.length > 2)
        .map(raiz))
    const musculo = new Set([
        ...palabras(e.primaryMuscle),
        ...palabras(terms.muscles[e.primaryMuscle] || ''),
    ].map(raiz))

    return {
        e, nombre, texto, movimiento, musculo,
        nombreRaiz: new Set([...nombre].map(raiz)),
        nombreEs: normalizar(e.nameEs || e.name),
    }
}

/**
 * Puntaje de una palabra de la consulta contra un ejercicio. 0 = no aparece.
 * 4 o mas es una coincidencia "real"; 2-3 es por parecido de tipeo.
 */
const puntajePalabra = (q, ix) => {
    if (ix.nombre.has(q) || ix.nombreRaiz.has(raiz(q))) return 10
    if (q.length >= 2) {
        for (const p of ix.nombre) if (p.startsWith(q)) return 8
    }
    if (ix.texto.has(q) || ix.texto.has(raiz(q))) return 5
    if (q.length >= 3) {
        for (const p of ix.texto) if (p.startsWith(q)) return 4
    }
    const max = tolerancia(q)
    if (max > 0) {
        for (const p of ix.nombre) if (distancia(q, p, max) <= max) return 3
        for (const p of ix.texto) if (distancia(q, p, max) <= max) return 2
    }
    return 0
}

/**
 * Busca en el indice.
 *
 * @returns {{ directos: object[], parecidos: object[] }} ejercicios del
 *   catalogo (las filas originales) ordenados por relevancia.
 */
const buscar = (indice, consulta, { maxParecidos = 12 } = {}) => {
    const qs = palabras(consulta)
    if (qs.length === 0) return { directos: indice.map(ix => ix.e), parecidos: [] }
    const frase = qs.join(' ')

    const matriz = indice.map(ix => qs.map(q => puntajePalabra(q, ix)))

    /*
      El parecido por tipeo solo se usa para una palabra que no encontro nada
      exacto en todo el catalogo. Si no, "plano" traia "plancha": esta a una
      letra de "plana", pero la palabra estaba bien escrita.
    */
    const hayExacto = qs.map((_, k) => matriz.some(fila => fila[k] >= 4))

    const puntuados = indice.map((ix, i) => {
        const porPalabra = matriz[i].map((v, k) => (hayExacto[k] && v < 4 ? 0 : v))
        const encontradas = porPalabra.filter(Boolean).length
        let puntaje = porPalabra.reduce((a, b) => a + b, 0)
        // Si buscas un musculo ("pecho"), primero los que lo trabajan como
        // principal: "Jalon al pecho" es de espalda.
        if (qs.some(q => ix.musculo.has(raiz(q)))) puntaje += 4
        // Bonus si el nombre empieza o contiene la frase entera.
        if (ix.nombreEs.startsWith(frase)) puntaje += 6
        else if (ix.nombreEs.includes(frase)) puntaje += 3
        return { ix, puntaje, encontradas }
    })

    /*
      A igual relevancia: primero los ejercicios mas comunes, despues la
      version mas simple (menos palabras que no buscaste: "Press de banca
      plano" antes que "Press de banca agarre cerrado") y recien despues el
      orden alfabetico. Asi al escribir "press banc" la primera sugerencia es
      el press de banca de siempre.
    */
    const buscadas = new Set(qs.map(raiz))
    const sobrantes = (ix) => palabras(ix.nombreEs)
        .filter(w => !VACIAS.has(w) && !buscadas.has(raiz(w)) && !PLANO.has(w)).length
    const orden = (a, b) => b.puntaje - a.puntaje
        || (POPULARES.has(b.ix.e.slug) - POPULARES.has(a.ix.e.slug))
        || sobrantes(a.ix) - sobrantes(b.ix)
        || a.ix.nombreEs.localeCompare(b.ix.nombreEs)

    let directos = puntuados.filter(r => r.encontradas === qs.length).sort(orden)

    /*
      Sin ningun resultado completo, se aceptan los que coinciden en la mayoria
      de las palabras: "press banca araña" igual muestra press de banca.
    */
    if (directos.length === 0 && qs.length > 1) {
        const minimo = Math.ceil(qs.length / 2)
        directos = puntuados.filter(r => r.encontradas >= minimo).sort(orden)
    }

    /*
      Parecidos: el mismo movimiento (comparten una palabra de movimiento, del
      mismo musculo) que alguno de los mejores resultados.
    */
    const mejores = directos.slice(0, 5).map(r => r.ix)
    const yaEstan = new Set(directos.map(r => r.ix.e.id))
    const parecidos = []
    const puntajeDe = new Map(puntuados.map(r => [r.ix.e.id, r.puntaje]))
    if (mejores.length > 0) {
        for (const ix of indice) {
            if (yaEstan.has(ix.e.id)) continue
            let afinidad = 0
            for (const m of mejores) {
                if (m.e.primaryMuscle !== ix.e.primaryMuscle) continue
                let comunes = 0
                for (const p of ix.movimiento) if (m.movimiento.has(p)) comunes++
                afinidad = Math.max(afinidad, comunes)
            }
            if (afinidad > 0) parecidos.push({ ix, afinidad, puntaje: puntajeDe.get(ix.e.id) || 0 })
        }
        // Primero el mismo movimiento mas parecido; a igualdad, el que mas
        // se acerca a lo que escribiste ("inclinado" antes que "declinado").
        parecidos.sort((a, b) => b.afinidad - a.afinidad || orden(a, b))
    }

    return {
        directos: directos.map(r => r.ix.e),
        parecidos: parecidos.slice(0, maxParecidos).map(r => r.ix.e),
    }
}

module.exports = { indexar, buscar, distancia, palabras }
