export function createCorsOptions(origins: string) {
  // RNF-02: Lee los orígenes autorizados separados por comas
  const allowedOrigins = origins
    .split(',')
    .map(origin => origin.trim())
    .filter(origin => origin.length > 0);

  // Impide utilizar una lista vacía, comodines o URLs inválidas
  if (
    allowedOrigins.length === 0 ||
    allowedOrigins.some(origin =>
      origin === '*' ||
      !/^https?:\/\/[^/\s]+$/.test(origin)
    )
  ) {
    throw new Error('CORS_ORIGINS debe contener orígenes válidos');
  }

  return {
    // Autoriza solamente los orígenes registrados
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) {
        return callback(null, true);
      }

      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(null, false);
    },

    // Métodos y encabezados autorizados para el navegador
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: false,
  };
}
