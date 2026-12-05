# StockMaster

Sistema de gestion de inventario desarrollado con NestJS, TypeScript, TypeORM y MySQL.

## Funcionalidades

- Registro e inicio de sesion con JWT y bcrypt.
- Roles ADMIN, BODEGUERO y CONSULTOR.
- Gestion de categorias y productos.
- Entradas y salidas de inventario.
- Validacion de existencias y prevencion de stock negativo.
- Historial de movimientos.
- Documentacion de API mediante Swagger.

## Requisitos

- Node.js y npm
- MySQL
- Git

## Instalacion

1. Clonar el repositorio:

git clone https://github.com/aerazop/StockMaster.git

2. Entrar al proyecto:

cd StockMaster

3. Instalar dependencias:

npm ci

4. Crear el archivo .env a partir de .env.example.

5. Configurar las variables de entorno y preparar la base de datos MySQL.

6. Iniciar el servidor:

npm run start:dev

## Swagger

http://localhost:3000/docs

## Seguridad

Nunca subir contrasenas reales, archivos .env o claves JWT al repositorio.

## Limite de solicitudes

El limite global predeterminado es de 100 solicitudes por minuto por IP y ruta.
El inicio de sesion (`POST /api/auth/login`) permite 5 intentos por minuto por
IP. Ambos limites y sus ventanas se pueden ajustar en `.env` con
`RATE_LIMIT_LIMIT`, `RATE_LIMIT_TTL_MS`, `LOGIN_RATE_LIMIT_LIMIT` y
`LOGIN_RATE_LIMIT_TTL_MS` (ventanas expresadas en milisegundos). Al exceder un
limite, la API responde `429 Too Many Requests` e incluye `Retry-After`.

## WebSockets (RF-01 y RF-02)

El servidor Socket.IO comparte el puerto de la API (http://localhost:3000). El
token obtenido en `POST /api/auth/login` se envia en el handshake:

    const socket = io('http://localhost:3000', { auth: { token } });

| Evento | Quien lo recibe | Contenido |
| --- | --- | --- |
| `inventory:stock-updated` | Todos los usuarios conectados | movimientoId, productoId, nombre, tipo, cantidad, stockActual, responsable (id, nombre), fecha |
| `inventory:low-stock` | ADMIN y BODEGUERO | productoId, nombre, stockActual, umbral |
| `users:presence-updated` | ADMIN | lista de id, nombre, rol, conectadoDesde |

Sin un token valido la conexion se rechaza con `No autorizado`. El rol se
consulta en la base de datos y el cliente no puede elegir sala. Los navegadores
solo pueden conectarse desde un origen incluido en `CORS_ORIGINS`.

## Base de datos

La configuracion y el esquema SQL deben prepararse localmente.
El archivo schema.sql no esta incluido en esta publicacion.

## Tecnologias

NestJS, TypeScript, TypeORM, MySQL, JWT, bcrypt y Swagger.
