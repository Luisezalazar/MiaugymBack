const jwt = require('jsonwebtoken')

const authMiddleware = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ error: 'Access token required' });
    }

    jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
        if (err) {
            /*
              401 (no 403): el problema es la sesion, no un permiso. Con el
              codigo la app sabe que tiene que pedir entrar de nuevo sin
              perder lo que tenias anotado.
            */
            const vencido = err.name === 'TokenExpiredError'
            return res.status(401).json({
                error: vencido ? 'Session expired' : 'Invalid token',
                code: vencido ? 'tokenExpired' : 'tokenInvalid',
            });
        }
        req.user = user;
        next();
    });
};

module.exports= authMiddleware;