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

## Base de datos

La configuracion y el esquema SQL deben prepararse localmente.
El archivo schema.sql no esta incluido en esta publicacion.

## Tecnologias

NestJS, TypeScript, TypeORM, MySQL, JWT, bcrypt y Swagger.
