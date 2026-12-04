import 'reflect-metadata';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../src/entities/usuario.entity';
import { RolesGuard } from '../src/security/guards/roles.guard';
import { ProductsController } from '../src/productos/productos.controller';
import { MovementsController } from '../src/movimientos/movimientos.controller';
import { UsersController } from '../src/usuarios/usuarios.controller';

describe('Seguridad - Cinco rutas protegidas', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);

  // Simula la petición de un usuario autenticado
  function verificarRol(
    controller: object,
    metodo: string,
    rol: Role,
  ): boolean {
    const handler = (controller as any)[metodo];

    const context = {
      getHandler: () => handler,
      getClass: () => controller.constructor,
      switchToHttp: () => ({
        getRequest: () => ({ user: { rol } }),
      }),
    } as unknown as ExecutionContext;

    return guard.canActivate(context);
  }

  it('1. ADMIN y BODEGUERO pueden crear productos', () => {
    const controller = new ProductsController({} as any);

    expect(verificarRol(controller, 'create', Role.ADMIN)).toBe(true);
    expect(verificarRol(controller, 'create', Role.BODEGUERO)).toBe(true);
    expect(verificarRol(controller, 'create', Role.CONSULTOR)).toBe(false);
  });

  it('2. Solo ADMIN puede modificar productos', () => {
    const controller = new ProductsController({} as any);

    expect(verificarRol(controller, 'update', Role.ADMIN)).toBe(true);
    expect(verificarRol(controller, 'update', Role.BODEGUERO)).toBe(false);
    expect(verificarRol(controller, 'update', Role.CONSULTOR)).toBe(false);
  });

  it('3. Solo ADMIN puede eliminar productos', () => {
    const controller = new ProductsController({} as any);

    expect(verificarRol(controller, 'delete', Role.ADMIN)).toBe(true);
    expect(verificarRol(controller, 'delete', Role.BODEGUERO)).toBe(false);
    expect(verificarRol(controller, 'delete', Role.CONSULTOR)).toBe(false);
  });

  it('4. Solo BODEGUERO puede registrar movimientos', () => {
    const controller = new MovementsController({} as any);

    expect(verificarRol(controller, 'create', Role.BODEGUERO)).toBe(true);
    expect(verificarRol(controller, 'create', Role.ADMIN)).toBe(false);
    expect(verificarRol(controller, 'create', Role.CONSULTOR)).toBe(false);
  });

  it('5. Solo ADMIN puede cambiar roles de usuarios', () => {
    const controller = new UsersController({} as any);

    expect(verificarRol(controller, 'role', Role.ADMIN)).toBe(true);
    expect(verificarRol(controller, 'role', Role.BODEGUERO)).toBe(false);
    expect(verificarRol(controller, 'role', Role.CONSULTOR)).toBe(false);
  });
});
