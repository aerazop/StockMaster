import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

export interface MovementReceipt {
  movimientoId: number;
  tipo: string;
  producto: string;
  cantidad: number;
  stockActual: number;
  fecha: Date;
  responsable: string;
  destinatario: string;
}

// RF-04: Datos necesarios para alertar a los administradores
export interface LowStockAlert {
  movimientoId: number;
  producto: string;
  categoria: string;
  stockActual: number;
  umbral: number;
  destinatarios: string[];
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async sendMovementReceipt(data: MovementReceipt): Promise<void> {
    const host = this.config.get<string>('SMTP_HOST');
    const port = Number(this.config.get('SMTP_PORT') ?? 587);
    const user = this.config.get<string>('SMTP_USER');
    const password = this.config.get<string>('SMTP_PASSWORD');
    const from = this.config.get<string>('SMTP_FROM');

    if (!host || !user || !password || !from) {
      throw new Error('Configuración SMTP incompleta');
    }

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Puerto SMTP inválido');
    }

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: {
        user,
        pass: password,
      },
    });

    const producto = this.escapeHtml(data.producto);
    const responsable = this.escapeHtml(data.responsable);
    const tipo = this.escapeHtml(data.tipo);

    const html = `
      <h2>StockMaster - Comprobante de movimiento</h2>
      <p><strong>Movimiento:</strong> ${data.movimientoId}</p>
      <p><strong>Tipo:</strong> ${tipo}</p>
      <p><strong>Producto:</strong> ${producto}</p>
      <p><strong>Cantidad:</strong> ${data.cantidad}</p>
      <p><strong>Stock resultante:</strong> ${data.stockActual}</p>
      <p><strong>Fecha:</strong> ${data.fecha.toISOString()}</p>
      <p><strong>Responsable:</strong> ${responsable}</p>
      <hr>
      <p>Comprobante generado por StockMaster.</p>
    `;

    await transporter.sendMail({
      from,
      to: data.destinatario,
      subject: `StockMaster - Movimiento #${data.movimientoId}`,
      html,
    });

    this.logger.log(
      `Comprobante enviado para movimiento ${data.movimientoId}`,
    );
  }

  // RF-04: Envía una alerta cuando las existencias llegan al umbral
  async sendLowStockAlert(data: LowStockAlert): Promise<void> {
    const host = this.config.get<string>('SMTP_HOST');
    const port = Number(this.config.get('SMTP_PORT') ?? 587);
    const user = this.config.get<string>('SMTP_USER');
    const password = this.config.get<string>('SMTP_PASSWORD');
    const from = this.config.get<string>('SMTP_FROM');

    // Comprueba que el servidor de correo esté configurado
    if (!host || !user || !password || !from) {
      throw new Error('Configuración SMTP incompleta');
    }

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Puerto SMTP inválido');
    }

    if (data.destinatarios.length === 0) {
      this.logger.warn('No existen administradores para recibir la alerta');
      return;
    }

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: {
        user,
        pass: password,
      },
    });

    // Escapa los textos para evitar contenido HTML no deseado
    const producto = this.escapeHtml(data.producto);
    const categoria = this.escapeHtml(data.categoria);

    const html = `
      <h2>StockMaster - Alerta de stock bajo</h2>
      <p>Un producto necesita reposición de inventario.</p>
      <p><strong>Producto:</strong> ${producto}</p>
      <p><strong>Categoría:</strong> ${categoria}</p>
      <p><strong>Stock actual:</strong> ${data.stockActual}</p>
      <p><strong>Umbral mínimo:</strong> ${data.umbral}</p>
      <p><strong>Movimiento:</strong> ${data.movimientoId}</p>
      <hr>
      <p>Alerta automática generada por StockMaster.</p>
    `;

    // BCC envía a todos los ADMIN sin mostrar sus direcciones entre sí
    await transporter.sendMail({
      from,
      to: from,
      bcc: data.destinatarios,
      subject: `StockMaster - Stock bajo: ${data.producto}`,
      html,
    });

    this.logger.log(
      `Alerta de stock bajo enviada para movimiento ${data.movimientoId}`,
    );
  }
}
