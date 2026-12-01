import 'dart:async';

import 'package:flutter/material.dart';

import 'staff_api.dart';
import 'kitchen_page.dart';
import 'restaurant_theme.dart';
import 'order_catalogue.dart';
import 'ready_alert.dart';
import 'cashier_page.dart';
import 'table_status.dart';
import 'staff_table_details.dart';
import 'staff_menu_chatbot.dart';

import 'package:flutter/services.dart';

const staffGreen = brandBlueDark;
String staffMoney(num value) =>
    '${value.toInt().toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]}.')} đ';
String itemStatus(String s) => switch (s) {
  'preparing' => 'Chờ bếp',
  'cooking' => 'Đang nấu',
  'completed' => 'Chờ phục vụ',
  'served' => 'Đã phục vụ',
  _ => s,
};

class StaffPage extends StatefulWidget {
  final StaffApi? api;
  final bool autoRefresh;
  const StaffPage({super.key, this.api, this.autoRefresh = true});
  @override
  State<StaffPage> createState() => _StaffPageState();
}

class _StaffPageState extends State<StaffPage> {
  late final StaffApi api;
  Timer? timer;
  int tab = 0;
  String area = 'Tất cả';
  bool initialLoading = true, refreshing = false, busy = false;
  String? error;
  final readyTracker = ReadyTracker();
  final alert = ReadyAlert();
  bool soundEnabled = true;
  String? alertMessage;
  String tableQuery = '';
  List<Map<String, dynamic>> tables = [], menu = [], items = [];
  List<Map<String, dynamic>> supportRequests = [];
  final Set<int> seenSupportRequestIds = {};
  List<Map<String, dynamic>> get ready =>
      items.where((i) => i['status'] == 'completed').toList();

  @override
  void initState() {
    super.initState();
    api = widget.api ?? StaffApi();
    unawaited(startAlerts());
    if (widget.autoRefresh) {
      timer = Timer.periodic(const Duration(seconds: 5), (_) {
        if (!busy) refresh();
      });
    }
  }

  Future<void> startAlerts() async {
    final enabled = await alert.enabled();
    if (!mounted) return;
    setState(() => soundEnabled = enabled);
    await refresh();
  }

  Future<void> testSound() async {
    final played = await alert.play();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          played
              ? 'Đã phát âm thử. Âm lượng phụ thuộc mức thông báo của thiết bị.'
              : 'Thiết bị này chưa phát được âm báo.',
        ),
      ),
    );
  }

  @override
  void dispose() {
    timer?.cancel();
    if (widget.api == null) api.client.close();
    super.dispose();
  }

  Future<void> refresh() async {
    if (refreshing) return;
    refreshing = true;
    try {
      final data = await api.snapshot();
      if (!mounted) return;
      final nextItems = (data['items'] as List).cast<Map<String, dynamic>>();
      final nextSupportRequests =
          ((data['supportRequests'] as List?) ?? const [])
              .cast<Map<String, dynamic>>();
      final newSupportRequests = nextSupportRequests
          .where(
            (request) =>
                seenSupportRequestIds.add((request['id'] as num).toInt()),
          )
          .toList();
      final newlyReady = readyTracker.update(nextItems);
      setState(() {
        tables = (data['tables'] as List).cast<Map<String, dynamic>>();
        menu = (data['menu'] as List).cast<Map<String, dynamic>>();
        items = nextItems;
        supportRequests = nextSupportRequests;
        if (newlyReady.isNotEmpty) {
          alertMessage =
              'Bếp đã xong ${newlyReady.length} dòng món · Bàn ${newlyReady.map((i) => i['tableCode']).toSet().join(', ')}';
        }
        error = null;
      });
      if (newlyReady.isNotEmpty && soundEnabled) {
        final played = await alert.play();
        if (mounted && !played) {
          setState(
            () => alertMessage = '$alertMessage · Không phát được âm thanh',
          );
        }
      }
      if (newSupportRequests.isNotEmpty && soundEnabled) await alert.play();
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      refreshing = false;
      if (mounted) setState(() => initialLoading = false);
    }
  }

  Future<void> mutate(Future<void> Function() action, String message) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await action();
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
      await refresh();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Color statusColor(String s) => tableStatusColor(s);

  Future<void> showServiceRequests() async {
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          title: const Text('Khách gọi nhân viên'),
          content: SizedBox(
            width: 420,
            child: supportRequests.isEmpty
                ? const Text('Hiện không có yêu cầu đang chờ.')
                : ListView.separated(
                    shrinkWrap: true,
                    itemCount: supportRequests.length,
                    separatorBuilder: (_, _) => const Divider(),
                    itemBuilder: (_, index) {
                      final request = supportRequests[index];
                      final requestedAt = DateTime.tryParse(
                        request['requestedAt'].toString(),
                      );
                      final time = requestedAt == null
                          ? ''
                          : '${requestedAt.hour.toString().padLeft(2, '0')}:${requestedAt.minute.toString().padLeft(2, '0')}';
                      return ListTile(
                        contentPadding: EdgeInsets.zero,
                        leading: const Icon(
                          Icons.room_service_outlined,
                          color: staffGreen,
                        ),
                        title: Text(
                          request['cashPayment'] == true
                              ? 'Bàn ${request['tableCode']} thanh toán tiền mặt'
                              : 'Bàn ${request['tableCode']} cần hỗ trợ',
                        ),
                        subtitle: Text('Gọi lúc $time'),
                        trailing: TextButton(
                          onPressed: () async {
                            try {
                              await api.acknowledgeServiceRequest(
                                (request['id'] as num).toInt(),
                              );
                              await refresh();
                              if (!mounted || !dialogContext.mounted) return;
                              setDialogState(() {});
                              if (supportRequests.isEmpty) {
                                Navigator.pop(dialogContext);
                              }
                            } catch (error) {
                              if (!dialogContext.mounted) return;
                              ScaffoldMessenger.of(dialogContext).showSnackBar(
                                SnackBar(content: Text(error.toString())),
                              );
                            }
                          },
                          child: const Text('Đã nhận'),
                        ),
                      );
                    },
                  ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Đóng'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Theme(
    data: restaurantTheme(),
    child: Scaffold(
      appBar: AppBar(
        backgroundColor: Colors.white,
        toolbarHeight: 76,
        title: const Row(
          children: [
            CircleAvatar(
              backgroundColor: staffGreen,
              child: Icon(Icons.badge_outlined, color: Colors.white),
            ),
            SizedBox(width: 12),
            Flexible(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'SMARTRES',
                      style: TextStyle(
                        fontSize: 10,
                        letterSpacing: 1.4,
                        color: staffGreen,
                      ),
                    ),
                    Text(
                      'Nhân viên',
                      style: TextStyle(
                        fontSize: 21,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Mở thu ngân',
            onPressed: () async {
              await Navigator.push<void>(
                context,
                MaterialPageRoute(builder: (_) => CashierPage(api: api)),
              );
              if (mounted) await refresh();
            },
            icon: const Icon(Icons.point_of_sale_outlined),
          ),
          IconButton(
            tooltip: 'Mở màn hình bếp',
            onPressed: () async {
              await Navigator.push<void>(
                context,
                MaterialPageRoute(builder: (_) => KitchenPage(api: api)),
              );
              if (mounted) await refresh();
            },
            icon: const Icon(Icons.soup_kitchen_outlined),
          ),
          IconButton(
            tooltip: 'Tải lại dữ liệu',
            onPressed: refresh,
            icon: const Icon(Icons.refresh),
          ),
          IconButton(
            tooltip: 'Thông báo',
            onPressed: () {
              if (supportRequests.isNotEmpty) {
                showServiceRequests();
              } else {
                setState(() => tab = 1);
              }
            },
            icon: Badge(
              label: Text('${ready.length + supportRequests.length}'),
              isLabelVisible: ready.isNotEmpty || supportRequests.isNotEmpty,
              child: const Icon(Icons.notifications_none),
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          if (busy) const LinearProgressIndicator(),
          if (supportRequests.isNotEmpty)
            MaterialBanner(
              backgroundColor: const Color(0xFFEAF2F8),
              content: Text(
                'Khách bàn ${supportRequests.map((request) => request['tableCode']).toSet().join(', ')} đang cần hỗ trợ.',
              ),
              leading: const Icon(
                Icons.room_service_outlined,
                color: brandOrange,
              ),
              actions: [
                TextButton(
                  onPressed: showServiceRequests,
                  child: const Text('Xem yêu cầu'),
                ),
              ],
            ),
          if (alertMessage != null && ready.isNotEmpty)
            MaterialBanner(
              backgroundColor: const Color(0xFFE6F0F8),
              content: Text(alertMessage!),
              leading: const Icon(Icons.room_service, color: brandOrange),
              actions: [
                TextButton(
                  onPressed: () => setState(() {
                    tab = 1;
                    alertMessage = null;
                  }),
                  child: const Text('Xem món'),
                ),
              ],
            ),
          if (error != null)
            MaterialBanner(
              content: Text('$error Dữ liệu đang hiển thị có thể đã cũ.'),
              actions: [
                TextButton(onPressed: refresh, child: const Text('Thử lại')),
              ],
            ),
          Expanded(
            child: AbsorbPointer(
              absorbing: busy,
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 900),
                  child: initialLoading
                      ? const Center(child: CircularProgressIndicator())
                      : tab == 0
                      ? tableView()
                      : tab == 1
                      ? orderView()
                      : profileView(),
                ),
              ),
            ),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: tab,
        onDestinationSelected: (i) => setState(() => tab = i),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.grid_view_outlined),
            selectedIcon: Icon(Icons.grid_view),
            label: 'Sơ đồ bàn',
          ),
          NavigationDestination(
            icon: Icon(Icons.room_service_outlined),
            selectedIcon: Icon(Icons.room_service),
            label: 'Phục vụ',
          ),
          NavigationDestination(
            icon: Icon(Icons.person_outline),
            selectedIcon: Icon(Icons.person),
            label: 'Cá nhân',
          ),
        ],
      ),
    ),
  );
  Widget tableView() => RefreshIndicator(
    onRefresh: refresh,
    child: ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(20),
      children: [
        const Text(
          'Khu vực phục vụ',
          style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 6),
        Text(
          error == null ? '● Đã kết nối dữ liệu' : '● Mất kết nối',
          style: TextStyle(
            color: error == null ? const Color(0xFF23886B) : Colors.red,
            fontSize: 12,
          ),
        ),
        const SizedBox(height: 20),
        Row(
          children: [
            metric(
              '${tables.where((t) => t['status'] != 'available').length}',
              'Bàn đang dùng',
            ),
            const SizedBox(width: 10),
            metric('${ready.length}', 'Món chờ phục vụ'),
          ],
        ),
        if (ready.isNotEmpty) ...[
          const SizedBox(height: 18),
          Card(
            color: const Color(0xFFE7F4EF),
            child: ListTile(
              onTap: () => setState(() => tab = 1),
              leading: const Icon(Icons.room_service),
              title: Text('${ready.length} món đã xong'),
              subtitle: const Text('Chạm để xem bàn nhận'),
              trailing: const Icon(Icons.chevron_right),
            ),
          ),
        ],
        const SizedBox(height: 24),
        const Text(
          'Sơ đồ bàn',
          style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          children:
              ['Tất cả', ...tables.map((t) => t['area'] as String).toSet()]
                  .map(
                    (a) => ChoiceChip(
                      label: Text(a),
                      selected: area == a,
                      onSelected: (_) => setState(() => area = a),
                    ),
                  )
                  .toList(),
        ),
        const SizedBox(height: 12),
        TextField(
          onChanged: (value) => setState(() => tableQuery = value),
          decoration: const InputDecoration(
            prefixIcon: Icon(Icons.search),
            hintText: 'Tìm bàn, ví dụ A03',
          ),
        ),
        const SizedBox(height: 12),
        const Text(
          'Chọn bàn để nhận khách hoặc gọi thêm món.',
          style: TextStyle(fontSize: 12, color: Colors.black54),
        ),
        const SizedBox(height: 14),
        if (tables.isEmpty)
          const Padding(
            padding: EdgeInsets.all(24),
            child: Text('Chưa tải được danh sách bàn.'),
          ),
        LayoutBuilder(
          builder: (context, size) {
            final visible = tables
                .where(
                  (t) =>
                      (area == 'Tất cả' || t['area'] == area) &&
                      matchesSearch(t['code'] as String, tableQuery),
                )
                .toList();
            return GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: size.maxWidth > 650 ? 4 : 2,
                mainAxisExtent: 172,
                crossAxisSpacing: 12,
                mainAxisSpacing: 12,
              ),
              itemCount: visible.length,
              itemBuilder: (_, i) {
                final t = visible[i];
                final color = statusColor(t['status'] as String);
                return Card(
                  color: Colors.white,
                  elevation: 0,
                  margin: EdgeInsets.zero,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(18),
                    side: BorderSide(color: color.withValues(alpha: .22)),
                  ),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(18),
                    onTap: () => tableDetails(t),
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  t['code'] as String,
                                  style: const TextStyle(
                                    fontSize: 23,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                              ),
                              Icon(
                                Icons.table_restaurant_outlined,
                                color: color,
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          DecoratedBox(
                            decoration: BoxDecoration(
                              color: color.withValues(alpha: .10),
                              borderRadius: BorderRadius.circular(20),
                            ),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 6,
                              ),
                              child: Text(
                                tableStatus(t['status'] as String),
                                style: TextStyle(
                                  color: color,
                                  fontWeight: FontWeight.w700,
                                  fontSize: 12,
                                ),
                              ),
                            ),
                          ),
                          const Spacer(),
                          Text(
                            '${t['area']} · ${t['guests'] == 0 ? '${t['seats']} chỗ' : '${t['guests']} khách'}',
                            style: const TextStyle(
                              fontSize: 12,
                              color: Colors.black54,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              },
            );
          },
        ),
      ],
    ),
  );
  Widget metric(String value, String label) => Expanded(
    child: Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            value,
            style: const TextStyle(
              fontSize: 28,
              fontWeight: FontWeight.w800,
              color: staffGreen,
            ),
          ),
          Text(
            label,
            style: const TextStyle(fontSize: 12, color: Colors.black54),
          ),
        ],
      ),
    ),
  );

  void tableDetails(Map<String, dynamic> t) => showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    constraints: BoxConstraints(
      maxHeight: MediaQuery.sizeOf(context).height * .92,
    ),
    builder: (sheetContext) => SafeArea(
      child: StaffTableDetails(
        api: api,
        table: t,
        autoRefresh: widget.autoRefresh,
        onSeat: (table) {
          Navigator.pop(sheetContext);
          seatTable(table);
        },
        onOrder: (table) {
          Navigator.pop(sheetContext);
          chooseDish(table);
        },
        onPayment: (table) {
          Navigator.pop(sheetContext);
          mutate(
            () => api.payment(table['id'] as int),
            'Đã gửi yêu cầu thanh toán.',
          );
        },
        onFinishVisit: (table) async {
          final confirmed = await showDialog<bool>(
            context: sheetContext,
            builder: (dialogContext) => AlertDialog(
              title: Text('Kết thúc lượt bàn ${table['code']}?'),
              content: const Text('Xác nhận khách đã rời bàn.'),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(dialogContext, false),
                  child: const Text('Quay lại'),
                ),
                FilledButton(
                  onPressed: () => Navigator.pop(dialogContext, true),
                  child: const Text('Kết thúc lượt'),
                ),
              ],
            ),
          );
          if (confirmed != true || !sheetContext.mounted) return;
          Navigator.pop(sheetContext);
          await mutate(
            () => api.finishVisit(table['id'] as int),
            'Đã kết thúc lượt.',
          );
        },
      ),
    ),
  );
  Future<void> seatTable(Map<String, dynamic> t) async {
    final guestController = TextEditingController(text: '1');
    int? selected;
    try {
      selected = await showDialog<int>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: Text('Nhận bàn ${t['code']}'),
          content: TextField(
            controller: guestController,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: const InputDecoration(
              labelText: 'Số lượng khách',
              hintText: 'Số lượng từ 1 trở lên',
              prefixIcon: Icon(Icons.people_outline),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: const Text('Hủy'),
            ),
            FilledButton(
              onPressed: () {
                final value = int.tryParse(guestController.text.trim());
                if (value == null || value < 1 || value > 99) {
                  ScaffoldMessenger.of(dialogContext).showSnackBar(
                    const SnackBar(content: Text('Số khách phải từ 1 đến 99.')),
                  );
                  return;
                }
                Navigator.of(dialogContext).pop(value);
              },
              child: const Text('Xác nhận'),
            ),
          ],
        ),
      );
    } finally {
      // Dialog còn đang hoàn tất animation tháo TextField; dispose ngay sẽ
      // kích hoạt Flutter assertion _dependents.isEmpty khi bấm Hủy/Xác nhận.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        guestController.dispose();
      });
    }
    if (selected != null && mounted) {
      final guests = selected;
      await mutate(
        () => api.seat(t['id'] as int, guests),
        'Đã nhận bàn ${t['code']}.',
      );
    }
  }

  Future<void> chooseDish(Map<String, dynamic> t) async {
    final sent = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => OrderSheet(table: t, menu: menu, api: api),
      ),
    );
    if (sent == true && mounted) {
      await refresh();
      if (mounted) setState(() => tab = 1);
    }
  }

  Widget orderView() => RefreshIndicator(
    onRefresh: refresh,
    child: ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(20),
      children: [
        const Text(
          'Món chờ phục vụ',
          style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 8),
        const Text('Kéo xuống để cập nhật đơn và trạng thái món.'),
        const SizedBox(height: 20),
        if (ready.isEmpty)
          const Padding(
            padding: EdgeInsets.all(20),
            child: Text('Chưa có món bếp đã hoàn thành.'),
          ),
        ...ready.map(
          (item) => Card(
            color: Colors.white,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'Bàn ${item['tableCode']}',
                    style: const TextStyle(
                      color: staffGreen,
                      fontWeight: FontWeight.w800,
                      fontSize: 20,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    item['name'] as String,
                    style: const TextStyle(fontSize: 17),
                  ),
                  Text('${item['quantity']} phần · Bếp đã hoàn thành'),
                  const SizedBox(height: 14),
                  FilledButton.icon(
                    onPressed: () => mutate(
                      () => api.serve(item['id'] as int),
                      'Đã xác nhận phục vụ.',
                    ),
                    icon: const Icon(Icons.check),
                    label: const Text('Xác nhận đã phục vụ'),
                  ),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: 20),
        const Text(
          'Các món đã gọi',
          style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
        ),
        if (items.isEmpty)
          const Padding(
            padding: EdgeInsets.only(top: 16),
            child: Text('Chưa có đơn. Hãy nhận bàn và gọi món.'),
          ),
        ...items.map(
          (i) => Card(
            color: Colors.white,
            child: ListTile(
              title: Text(
                'Bàn ${i['tableCode']} · ${i['name']} × ${i['quantity']}',
              ),
              subtitle: Text(
                '${itemStatus(i['status'] as String)} · ${staffMoney(num.parse(i['unitPrice'].toString()) * (i['quantity'] as int))}${(i['customerNote'] as String? ?? '').trim().isEmpty ? '' : ' · Ghi chú đơn: ${i['customerNote']}'}',
              ),
            ),
          ),
        ),
      ],
    ),
  );
  Widget profileView() => ListView(
    padding: const EdgeInsets.all(24),
    children: [
      SwitchListTile(
        title: const Text('Âm báo món hoàn thành'),
        subtitle: const Text(
          'Báo 3 tiếng khi có món mới sẵn sàng, trong lúc app đang mở.',
        ),
        value: soundEnabled,
        onChanged: (v) async {
          await alert.setEnabled(v);
          if (mounted) setState(() => soundEnabled = v);
        },
      ),
      OutlinedButton.icon(
        onPressed: testSound,
        icon: const Icon(Icons.volume_up),
        label: const Text('Thử âm báo'),
      ),
      const Padding(
        padding: EdgeInsets.symmetric(vertical: 12),
        child: Text(
          'Tăng âm lượng thông báo trên thiết bị để nghe rõ. Chưa hỗ trợ báo khi đóng app hoặc khóa màn hình.',
        ),
      ),
      CircleAvatar(
        radius: 42,
        backgroundColor: staffGreen,
        child: Icon(Icons.badge_outlined, size: 36, color: Colors.white),
      ),
      SizedBox(height: 20),
      Center(
        child: Text(
          'SmartRes Nhân viên',
          style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
        ),
      ),
      SizedBox(height: 24),
      ListTile(
        leading: Icon(Icons.storage),
        title: Text('Dữ liệu được lưu trên máy chủ'),
        subtitle: Text('Bàn, menu và đơn hàng đồng bộ từ MySQL.'),
      ),
      ListTile(
        leading: Icon(Icons.info_outline),
        title: Text('Bản phát triển nội bộ'),
        subtitle: Text('Chưa cấu hình đăng nhập và phân quyền nhân viên.'),
      ),
    ],
  );
}

class OrderSheet extends StatefulWidget {
  final Map<String, dynamic> table;
  final List<Map<String, dynamic>> menu;
  final StaffApi api;
  const OrderSheet({
    super.key,
    required this.table,
    required this.menu,
    required this.api,
  });
  @override
  State<OrderSheet> createState() => _OrderSheetState();
}

class _OrderSheetState extends State<OrderSheet> {
  final Map<int, int> cart = {};
  bool sending = false;
  String? error, requestId;
  num get total => widget.menu.fold<num>(
    0,
    (v, m) => v + (m['price'] as num) * (cart[m['id']] ?? 0),
  );
  void change(int id, int delta) {
    if (sending) return;
    setState(() {
      final q = (cart[id] ?? 0) + delta;
      if (q <= 0) {
        cart.remove(id);
      } else if (q <= 99) {
        cart[id] = q;
      }
      requestId = null;
      error = null;
    });
  }

  Future<void> send() async {
    if (sending || cart.isEmpty) return;
    setState(() {
      sending = true;
      error = null;
    });
    requestId ??= newRequestId();
    try {
      final result = await widget.api.order(
        widget.table['id'] as int,
        cart,
        requestId!,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Đã lưu đơn ${result['orderCode']} · ${staffMoney(result['totalAmount'] as num)}',
          ),
        ),
      );
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        setState(() => error = '${e.toString()} Giỏ vẫn được giữ để thử lại.');
      }
    } finally {
      if (mounted) setState(() => sending = false);
    }
  }

  Future<void> openChatbot() => showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: false,
    builder: (_) => StaffMenuChatbot(
      api: widget.api,
      table: widget.table,
      menu: widget.menu,
      cart: cart,
      onAdd: (id) => change(id, 1),
    ),
  );

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !sending,
    child: OrderCatalogue(
      table: widget.table,
      menu: widget.menu,
      cart: cart,
      sending: sending,
      error: error,
      total: total,
      change: change,
      send: send,
      openChatbot: openChatbot,
    ),
  );
}
