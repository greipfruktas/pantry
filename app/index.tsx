import { Redirect } from 'expo-router';

import { rootRoute } from './routes';

export default function IndexRoute() {
  return <Redirect href={rootRoute} />;
}
