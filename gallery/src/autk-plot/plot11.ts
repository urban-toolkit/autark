import { onExampleDispose, runExample } from '../example';
import { airportTrips } from './airport-trips';

void runExample(async () => onExampleDispose((await airportTrips()).dispose), true);
