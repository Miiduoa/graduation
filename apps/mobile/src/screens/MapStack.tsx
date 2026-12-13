/* eslint-disable */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { CampusHubScreen } from './CampusHubScreen';
import { CampusDirectoryScreen } from './CampusDirectoryScreen';
import { ExploreScreen } from './ExploreScreen';
import { AccessibleRouteScreen } from './AccessibleRouteScreen';
import { OnBusModeScreen } from './OnBusModeScreen';
import { GoogleMapsLikeScreen } from './GoogleMapsLikeScreen';
import { BusStopDetailScreen } from './BusStopDetailScreen';
import { TripPlannerScreen } from './TripPlannerScreen';
import { IndoorFloorMapScreen } from './IndoorFloorMapScreen';
import { TransportHubScreen } from './TransportHubScreen';
import CafeteriaAiFirstScreen from './CafeteriaAiFirstScreen';
import MyOrdersScreen from './MyOrdersScreen';
import {
  NuniFoodMenuScreen,
  NuniFoodOrderScreen,
  NuniFoodPickupTicketScreen,
} from './nuni/NuniFood';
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
import EventsListAiFirstScreen from './EventsListAiFirstScreen';
import EventDetailAiFirstScreen from './EventDetailAiFirstScreen';
import PersonalCalendarScreen, { CampusEventCalendarDraftScreen } from './PersonalCalendarScreen';
import PersonalTimetableScreen from './PersonalTimetableScreen';
import PersonalImportScreen from './PersonalImportScreen';
import { UnifiedCalendarScreen } from './UnifiedCalendarScreen';
import { useThemeMode } from '../state/theme';
import { useAppStackChrome } from '../components/AppTopBar';

const Stack = createNativeStackNavigator<any, undefined>();

export function MapStack() {
  useThemeMode();
  const { screenOptions, screenLayout } = useAppStackChrome();

  return (
    <Stack.Navigator id={undefined} initialRouteName="CampusDirectory" screenOptions={screenOptions} screenLayout={screenLayout}>
      {/* 校園分頁首頁（Figma M26 樣式）：服務目錄、搜尋與在地圖搜尋。 */}
      <Stack.Screen name="CampusDirectory" component={CampusDirectoryScreen} options={{ title: '校園', headerShown: false }} />
      <Stack.Screen
        name="Explore"
        component={ExploreScreen}
        options={{ title: '校園', headerShown: false }}
      />
      <Stack.Screen
        name="CampusHome"
        component={CampusHubScreen}
        options={{ title: '搜尋校園服務', headerShown: false }}
      />
      {/* Map 舊路由與 ARNavigation 已於 2026-12 第二階段下導覽，程式碼保留一個版本後再刪；
          唯一保留的地圖是 MapV2（GoogleMapsLikeScreen）。 */}
      <Stack.Screen
        name="MapV2"
        component={GoogleMapsLikeScreen}
        options={{ title: '地圖', headerShown: false }}
      />
      <Stack.Screen
        name="PoiDetail"
        component={PoiDetailAiFirstScreen}
        options={{ title: '點位詳情', headerShown: false }}
      />
      <Stack.Screen
        name="AccessibleRoute"
        component={AccessibleRouteScreen}
        options={{ title: '無障礙設施', headerShown: false }}
      />
      <Stack.Screen
        name="BusSchedule"
        component={BusAiFirstScreen}
        options={{ title: '公車', headerShown: false }}
      />
      <Stack.Screen
        name="BusV2"
        component={BusAiFirstScreen}
        options={{ title: '公車', headerShown: false }}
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
        options={{ title: '附近餐廳', headerShown: false }}
      />
      <Stack.Screen
        name="Cafeteria"
        component={CafeteriaAiFirstScreen}
        options={{ title: '附近餐廳', headerShown: false }}
      />
      {/* g09 附近餐廳 flow: M29 list → M30/M31 menu and checkout → M32 progress → M33 ticket. */}
      <Stack.Screen
        name="FoodNearby"
        component={CafeteriaAiFirstScreen}
        options={{ title: '附近餐廳', headerShown: false }}
      />
      <Stack.Screen
        name="FoodMenu"
        component={NuniFoodMenuScreen}
        options={{ title: '餐點選擇', headerShown: false }}
      />
      <Stack.Screen
        name="FoodOrder"
        component={NuniFoodOrderScreen}
        options={{ title: '訂單進度', headerShown: false }}
      />
      <Stack.Screen
        name="FoodPickupTicket"
        component={NuniFoodPickupTicketScreen}
        options={{ title: '取餐憑證', headerShown: false }}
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
        options={{ title: '我的菜單提醒', headerShown: false }}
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
        options={{ title: '職涯與實習', headerShown: false }}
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
        options={{ title: '文件與列印', headerShown: false }}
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
      {/* 校園分頁的「校園活動」方塊留在本分頁內開啟（今天分頁也註冊同一組畫面）。 */}
      <Stack.Screen
        name="活動總覽"
        component={EventsListAiFirstScreen}
        options={{ title: '活動', headerShown: false }}
      />
      <Stack.Screen
        name="活動詳情"
        component={EventDetailAiFirstScreen}
        options={{ title: '活動詳情', headerShown: false }}
      />
      <Stack.Screen
        name="CampusEventCalendarDraft"
        component={CampusEventCalendarDraftScreen}
        options={{ title: '新增行程', headerShown: false }}
      />
      {/* 校園目錄的「校園行事曆」留在本分頁開啟，三個範圍在這裡切換，返回回到目錄。 */}
      <Stack.Screen
        name="SmartCalendarScreen"
        component={UnifiedCalendarScreen}
        options={{ title: '行事曆', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalCalendar"
        component={PersonalCalendarScreen}
        options={{ title: '行事曆', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalTimetable"
        component={PersonalTimetableScreen}
        options={{ title: '我的課表', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalImport"
        component={PersonalImportScreen}
        options={{ title: '匯入我的資料', headerShown: false }}
      />
      <Stack.Screen name="Payment" component={PaymentScreen} options={{ title: '校園支付' }} />
    </Stack.Navigator>
  );
}
