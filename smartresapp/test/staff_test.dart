import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:smartresapp/staff_api.dart';
import 'package:smartresapp/staff_page.dart';
import 'package:smartresapp/ready_alert.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(
    () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(ReadyAlert.channel, (_) async => true),
  );
  tearDown(
    () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(ReadyAlert.channel, null),
  );
  testWidgets(
    'Chatbot hỏi tình trạng quán rồi đặt món gợi ý cho bàn được nhắc',
    (tester) async {
      final client = MockClient((req) async {
        if (req.url.path.endsWith('/chatbot/message')) {
          final message =
              (jsonDecode(req.body) as Map<String, dynamic>)['message']
                  as String;
          if (message.contains('bao nhiêu bàn')) {
            return http.Response(
              jsonEncode({
                'reply': 'Quán có 1 bàn đang phục vụ: A01.',
                'suggestions': [],
              }),
              200,
              headers: {'content-type': 'application/json'},
            );
          }
          return http.Response(
            jsonEncode({
              'reply': 'Món ít cay phù hợp.',
              'suggestions': [
                {
                  'id': 7,
                  'name': 'Cơm gà',
                  'price': 45000,
                  'description': 'Món chính',
                  'reason': 'Ít cay',
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (req.url.path.endsWith('/orders')) {
          final body = jsonDecode(req.body) as Map<String, dynamic>;
          expect(body['tableId'], 1);
          expect(body['items'], [
            {'menuItemId': 7, 'quantity': 1},
          ]);
          return http.Response(
            '{"orderCode":"SR-TEST","totalAmount":45000}',
            201,
            headers: {'content-type': 'application/json'},
          );
        }
        return http.Response(
          jsonEncode({
            'tables': [
              {
                'id': 1,
                'code': 'A01',
                'area': 'Tầng 1',
                'seats': 4,
                'guests': 2,
                'status': 'dining',
              },
              {
                'id': 2,
                'code': 'A02',
                'area': 'Tầng 1',
                'seats': 4,
                'guests': 1,
                'status': 'dining',
              },
            ],
            'menu': [
              {
                'id': 7,
                'name': 'Cơm gà',
                'price': 45000,
                'available': true,
                'category': 'Món chính',
              },
            ],
            'items': [],
            'supportRequests': [],
          }),
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
      });
      addTearDown(client.close);
      await tester.pumpWidget(
        MaterialApp(
          home: StaffPage(api: StaffApi(client: client), autoRefresh: false),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byTooltip('Mở trợ lý chatbot'), findsOneWidget);
      await tester.tap(find.byTooltip('Mở trợ lý chatbot'));
      await tester.pumpAndSettle();
      expect(find.text('Trợ lý nhân viên'), findsOneWidget);
      await tester.enterText(
        find.byType(TextField).last,
        'Quán có bao nhiêu bàn đang phục vụ?',
      );
      await tester.tap(find.byTooltip('Gửi câu hỏi'));
      await tester.pumpAndSettle();
      expect(find.text('Quán có 1 bàn đang phục vụ: A01.'), findsOneWidget);
      await tester.enterText(find.byType(TextField).last, 'Gợi ý món ít cay');
      await tester.tap(find.byTooltip('Gửi câu hỏi'));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byType(TextField).last,
        'Đặt món vừa gợi ý cho bàn A01',
      );
      await tester.tap(find.byTooltip('Gửi câu hỏi'));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Đã gửi đơn SR-TEST cho bàn A01'),
        findsOneWidget,
      );
    },
  );

  testWidgets('Nhận dữ liệu server và xác nhận phục vụ qua API', (
    tester,
  ) async {
    bool served = false;
    final client = MockClient((req) async {
      if (req.method == 'POST') {
        expect(req.url.path, '/api/staff/items/12/serve');
        served = true;
        return http.Response('{"ok":true}', 200);
      }
      return http.Response(
        jsonEncode({
          'tables': [
            {
              'id': 1,
              'code': 'A01',
              'area': 'Tầng 1',
              'seats': 4,
              'guests': 2,
              'status': 'dining',
            },
            {
              'id': 2,
              'code': 'B01',
              'area': 'Tầng 2',
              'seats': 4,
              'guests': 0,
              'status': 'available',
            },
          ],
          'menu': [],
          'items': [
            {
              'id': 12,
              'tableCode': 'A01',
              'name': 'Cơm chiên',
              'quantity': 2,
              'status': served ? 'served' : 'completed',
              'unitPrice': 45000,
            },
          ],
        }),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    addTearDown(client.close);
    await tester.pumpWidget(
      MaterialApp(
        home: StaffPage(api: StaffApi(client: client), autoRefresh: false),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Phục vụ'));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(ListView).first, const Offset(0, -280));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Xác nhận đã phục vụ').hitTestable());
    await tester.pumpAndSettle();
    expect(served, true);
    expect(find.text('Xác nhận đã phục vụ'), findsNothing);
    expect(find.text('Đã phục vụ · 90.000 đ'), findsOneWidget);
    await tester.tap(find.text('Sơ đồ bàn').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Tầng 2').first);
    await tester.pumpAndSettle();
    await tester.drag(find.byType(ListView).first, const Offset(0, -300));
    await tester.pumpAndSettle();
    expect(find.text('B01'), findsOneWidget);
    expect(find.text('A01'), findsNothing);
  });
  testWidgets('Mất mạng hiển thị lỗi thay vì dữ liệu mẫu', (tester) async {
    final client = MockClient(
      (_) async => throw http.ClientException('offline'),
    );
    addTearDown(client.close);
    await tester.pumpWidget(
      MaterialApp(
        home: StaffPage(api: StaffApi(client: client), autoRefresh: false),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('Không kết nối được máy chủ.'), findsOneWidget);
    expect(find.text('A01'), findsNothing);
  });
}
