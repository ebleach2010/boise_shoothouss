/** One place to make a vehicle view from its kind. */
import { VehicleKind } from './dims';
import { VehicleView } from './view';
import { Taxi, Car } from './Taxi';
import { Motorcycle } from './Motorcycle';
import { Helicopter } from './Helicopter';

export function createVehicle(kind: VehicleKind): VehicleView {
  switch (kind) {
    case 'taxi': return new Taxi();
    case 'car': return new Car();
    case 'moto': return new Motorcycle();
    case 'heli': return new Helicopter();
  }
}
