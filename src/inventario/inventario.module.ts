import { Module } from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { NotificacionesModule } from '../notificaciones/notificaciones.module';
import { RealtimeModule } from '../realtime/realtime.module';

@Module({
  // Importa el módulo que proporciona el servicio de correo electrónico
  imports: [
    NotificacionesModule,
    RealtimeModule,
  ],

  // Permite que NestJS administre el servicio de inventario
  providers: [
    InventoryService,
  ],

  // Comparte InventoryService con productos, categorías y movimientos
  exports: [
    InventoryService,
  ],
})
export class InventarioModule {}
