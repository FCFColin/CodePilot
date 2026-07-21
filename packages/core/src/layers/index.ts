// Layer assembly entry - Effect-TS Layer centralized export
import { Layer } from 'effect';
import { TelemetryNoopLive } from '../telemetry';

/**
 * buildAppBaseLayer - base Layer merge (Telemetry only).
 * Task 2.2: DbService thin wrapper Tag removed; business code uses DrizzleDbService directly.
 * Task 2.3: ConfigService/LoggerService thin wrapper Tags removed; business code uses ConfigManager / Effect built-in logging.
 */
export function buildAppBaseLayer() {
  return Layer.mergeAll(TelemetryNoopLive);
}
