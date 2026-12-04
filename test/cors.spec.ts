import { createCorsOptions } from '../src/config/cors.config';

describe('RNF-02 - Seguridad CORS', () => {
  const cors = createCorsOptions(
    'http://localhost:3000,http://localhost:5173',
  );

  // Comprueba si un origen recibe autorización CORS
  async function verificarOrigen(
    origin: string | undefined,
  ): Promise<boolean | undefined> {
    return new Promise((resolve, reject) => {
      cors.origin(origin, (error, allow) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(allow);
      });
    });
  }

  it('permite el origen autorizado localhost:5173', async () => {
    await expect(
      verificarOrigen('http://localhost:5173'),
    ).resolves.toBe(true);
  });

  it('permite el origen autorizado localhost:3000', async () => {
    await expect(
      verificarOrigen('http://localhost:3000'),
    ).resolves.toBe(true);
  });

  it('no autoriza un origen desconocido', async () => {
    await expect(
      verificarOrigen('https://sitio-no-autorizado.com'),
    ).resolves.toBe(false);
  });

  it('permite solicitudes sin encabezado Origin', async () => {
    await expect(
      verificarOrigen(undefined),
    ).resolves.toBe(true);
  });

  // Verifica los métodos y encabezados autorizados
  it('configura los métodos HTTP permitidos', () => {
    expect(cors.methods).toEqual([
      'GET',
      'POST',
      'PATCH',
      'DELETE',
      'OPTIONS',
    ]);
  });

  it('permite Authorization y Content-Type', () => {
    expect(cors.allowedHeaders).toEqual([
      'Content-Type',
      'Authorization',
    ]);
  });

  it('no habilita credenciales del navegador', () => {
    expect(cors.credentials).toBe(false);
  });

  // Evita configuraciones abiertas o sin orígenes definidos
  it('rechaza una lista de orígenes vacía', () => {
    expect(() => createCorsOptions('')).toThrow(
      'CORS_ORIGINS debe contener orígenes válidos',
    );
  });

  it('rechaza el comodín que permitiría cualquier origen', () => {
    expect(() => createCorsOptions('*')).toThrow();
  });

  it('rechaza direcciones con formato inválido', () => {
    expect(() => createCorsOptions('dominio-invalido')).toThrow();
  });
});
