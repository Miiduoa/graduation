/* eslint-disable */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { CampusHubScreen } from './CampusHubScreen';
import { ExploreScreen } from './ExploreScreen';
import { ARNavigationScreen } from './ARNavigationScreen';
import { AccessibleRouteScreen } from './AccessibleRouteScreen';
import { OnBusModeScreen } from './OnBusModeScreen';
import { GoogleMapsLikeScreen } from './GoogleMapsLikeScreen';
import { BusStopDetailScreen } from './BusStopDetailScreen';
import { TripPlannerScreen } from './TripPlannerScreen';
import { IndoorFloorMapScreen } from './IndoorFloorMapScreen';
import { TransportHubScreen } from './TransportHubScreen';
import CafeteriaAiFirstScreen from './CafeteriaAiFirstScreen';
import MyOrdersScreen from './MyOrdersScreen';
import PoiDetailAiFirstScreen from './PoiDetailAiFirstScreen';
import BusAiFirstScreen from './BusAiFirstScreen';
import MenuDetailAiFirstScreen from './MenuDetailAiFirstScreen';
import LibraryAiFirstScreen from './LibraryAiFirstScreen';
import SchoolInfoScreen from './SchoolInfoScreen';
import { DormitoryScreen, dormNotificationView } from './DormitoryScreen';
import { CareerScreen } from './CareerScreen';
import { GroupsScreen } from './GroupsScreen';
import { ClubDetailScreen } from './ClubDetailScreen';
import { OrderingScreen } from './OrderingScreen';
import { MenuSubscriptionScreen } from './MenuSubscriptionScreen';
import { LibraryCatalogScreen } from './LibraryCatalogScreen';
import { HealthScreen } from './HealthScreen';
import { PrintServiceScreen } from './PrintServiceScreen';
import { LostFoundScreen } from './LostFoundScreen';
import { LostFoundDetailScreen } from './LostFoundDetailScreen';
import { LostFoundPostScreen } from './LostFoundPostScreen';
import { PlatformLostFoundScreen } from './PlatformLostFoundScreen';
import { PaymentScreen } from './PaymentScreen';
import StorefrontScreen from './StorefrontScreen';
import HonestOrderScreen from './HonestOrderScreen';
import { useThemeMode } from '../state/theme';
import { useStackScreenOptions } from '../ui/navigationTheme';

const Stack = createNativeStackNavigator<any, undefined>();

export function MapStack() {
  useThemeMode();
  const screenOptions = useStackScreenOptions();

  return (
    <Stack.Navigator id={undefined} initialRouteName="Explore" screenOptions={screenOptions}>
      <Stack.Screen
        name="Explore"
        component={ExploreScreen}
        options={{ title: '探索', headerShown: false }}
      />
      <Stack.Screen
        name="CampusHome"
        component={CampusHubScreen}
        options={{ title: '全部校園服務', headerShown: false }}
      />
      {/* Map 保留為舊連結的相容入口。 */}
      <Stack.Screen
        name="Map"
        component={GoogleMapsLikeScreen}
        options={{ title: '校園地圖', headerShown: false }}
      />
      <Stack.Screen
        name="MapV2"
        component={GoogleMapsLikeScreen}
        options={{ title: '校園地圖', headerShown: false }}
      />
      <Stack.Screen
        name="PoiDetail"
        component={PoiDetailAiFirstScreen}
        options={{ title: '點位詳情', headerShown: false }}
      />
      <Stack.Screen
        name="ARNavigation"
        component={ARNavigationScreen}
        options={{ title: 'AR 導航' }}
      />
      <Stack.Screen
        name="AccessibleRoute"
        component={AccessibleRouteScreen}
        options={{ title: '無障礙設施', headerShown: false }}
      />
      <Stack.Screen
        name="BusSchedule"
        component={BusAiFirstScreen}
        options={{ title: '校園公車', headerShown: false }}
      />
      <Stack.Screen
        name="BusV2"
        component={BusAiFirstScreen}
        options={{ title: '校園公車', headerShown: false }}
      />
      <Stack.Screen
        name="OnBusMode"
        component={OnBusModeScreen}
        options={{ title: '搭車中', headerShown: false }}
      />
      <Stack.Screen
        name="BusStopDetail"
        component={BusStopDetailScreen}
        options={{ title: '站點詳情' }}
      />
      <Stack.Screen
        name="TripPlanner"
        component={TripPlannerScreen}
        options={{ title: '路線規劃' }}
      />
      <Stack.Screen
        name="IndoorFloorMap"
        component={IndoorFloorMapScreen}
        options={{ title: '樓層平面圖', headerShown: false }}
      />
      <Stack.Screen
        name="TransportHub"
        component={TransportHubScreen}
        options={{ title: '交通資訊' }}
      />
      <Stack.Screen
        name="餐廳總覽"
        component={CafeteriaAiFirstScreen}
        options={{ title: '餐廳', headerShown: false }}
      />
      <Stack.Screen
        name="Cafeteria"
        component={CafeteriaAiFirstScreen}
        options={{ title: '餐廳', headerShown: false }}
      />
      <Stack.Screen
        name="MenuDetail"
        component={MenuDetailAiFirstScreen}
        options={{ title: '餐廳', headerShown: false }}
      />
      <Stack.Screen name="Ordering" component={OrderingScreen} options={{ title: '餐廳訂單' }} />
      <Stack.Screen
        name="Storefront"
        component={StorefrontScreen}
        options={{ title: '店面', headerShown: false }}
      />
      <Stack.Screen
        name="HonestOrder"
        component={HonestOrderScreen}
        options={{ title: '到店家網站訂餐', headerShown: false }}
      />
      <Stack.Screen
        name="StudentOrders"
        component={MyOrdersScreen}
        options={{ title: '我的訂單', headerShown: false }}
      />
      <Stack.Screen
        name="MenuSubscription"
        component={MenuSubscriptionScreen}
        options={{ title: '菜單訂閱' }}
      />
      <Stack.Screen
        name="Library"
        component={LibraryAiFirstScreen}
        options={{ title: '圖書館', headerShown: false }}
      />
      <Stack.Screen
        name="Dormitory"
        component={DormitoryScreen}
        getId={({ params }) =>
          dormNotificationView(params?.notificationView) ? 'resident-notification' : 'workspace'
        }
        options={{ title: '宿舍', headerShown: false }}
      />
      <Stack.Screen
        name="Career"
        component={CareerScreen}
        options={{ title: '職涯', headerShown: false }}
      />
      <Stack.Screen name="Clubs" component={GroupsScreen} options={{ title: '社團' }} />
      <Stack.Screen
        name="ClubDetail"
        component={ClubDetailScreen}
        options={{ title: '社團詳情' }}
      />
      <Stack.Screen
        name="SchoolInfo"
        component={SchoolInfoScreen}
        options={{ title: '學校資訊', headerShown: false }}
      />
      <Stack.Screen
        name="LibraryCatalog"
        component={LibraryCatalogScreen}
        options={{ title: '館藏查詢', headerShown: false }}
      />
      <Stack.Screen
        name="Health"
        component={HealthScreen}
        options={{ title: '校園健康', headerShown: false }}
      />
      <Stack.Screen
        name="PrintService"
        component={PrintServiceScreen}
        options={{ title: '列印服務' }}
      />
      <Stack.Screen name="LostFound" component={LostFoundScreen} options={{ title: '失物招領' }} />
      <Stack.Screen
        name="PlatformLostFound"
        component={PlatformLostFoundScreen}
        options={{ title: '平台失物招領' }}
      />
      <Stack.Screen
        name="LostFoundDetail"
        component={LostFoundDetailScreen}
        options={{ title: '物品詳情' }}
      />
      <Stack.Screen
        name="LostFoundPost"
        component={LostFoundPostScreen}
        options={{ title: '發布招領' }}
      />
      <Stack.Screen name="Payment" component={PaymentScreen} options={{ title: '校園支付' }} />
    </Stack.Navigator>
  );
}
