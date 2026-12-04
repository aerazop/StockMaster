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
}
