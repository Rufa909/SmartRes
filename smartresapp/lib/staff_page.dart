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
  String tableQuery = '', serviceQuery = '', serviceFilter = 'all';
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
      floatingActionButton: Tooltip(
        message: 'Mở trợ lý chatbot',
        child: Material(
          color: brandBlue,
          elevation: 10,
          shape: const CircleBorder(
            side: BorderSide(color: Colors.white, width: 4),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: initialLoading ? null : openStaffChatbot,
            child: const SizedBox(
              width: 48,
              height: 48,
              child: Icon(
                Icons.chat_bubble_outline,
                size: 20,
                color: Colors.white,
              ),
            ),
          ),
        ),
      ),
    ),
  );

  Future<void> openStaffChatbot() async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: false,
      builder: (_) => StaffMenuChatbot(api: api, tables: tables, menu: menu),
    );
  }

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

  Widget orderView() {
    final query = serviceQuery.trim().toLowerCase();
    final visibleItems = items.where((item) {
      if (query.isEmpty) return true;
      final searchable = [
        item['tableCode'],
        item['name'],
        item['orderCode'],
        item['customerNote'],
      ].whereType<Object>().join(' ').toLowerCase();
      return searchable.contains(query);
    }).toList();
    final readyItems = visibleItems
        .where((item) => item['status'] == 'completed')
        .toList();
    final preparingItems = visibleItems
        .where((item) => item['status'] == 'preparing')
        .toList();
    final cookingItems = visibleItems
        .where((item) => item['status'] == 'cooking')
        .toList();
    final servedItems = visibleItems
        .where((item) => item['status'] == 'served')
        .toList();
    final filteredCount = switch (serviceFilter) {
      'ready' => readyItems.length,
      'kitchen' => preparingItems.length + cookingItems.length,
      'served' => servedItems.length,
      _ => visibleItems.length,
    };
    final groups = <String, List<Map<String, dynamic>>>{};
    for (final item in visibleItems) {
      final tableCode = item['tableCode']?.toString() ?? 'Chưa rõ bàn';
      groups.putIfAbsent(tableCode, () => []).add(item);
    }

    return RefreshIndicator(
      onRefresh: refresh,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 18, 16, 24),
        children: [
          Row(
            children: [
              const Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Theo dõi món',
                      style: TextStyle(
                        fontSize: 26,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    SizedBox(height: 4),
                    Text(
                      'Cập nhật theo tiến độ bếp',
                      style: TextStyle(color: Color(0xFF68717D)),
                    ),
                  ],
                ),
              ),
              IconButton.filledTonal(
                tooltip: 'Cập nhật đơn',
                onPressed: refreshing ? null : refresh,
                icon: const Icon(Icons.refresh_rounded),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              Expanded(
                child: serviceMetric(
                  readyItems.length,
                  'Cần mang ra',
                  Icons.room_service_outlined,
                  const Color(0xFFE7F4EF),
                  const Color(0xFF176B5B),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: serviceMetric(
                  preparingItems.length + cookingItems.length,
                  'Đang ở bếp',
                  Icons.soup_kitchen_outlined,
                  const Color(0xFFE6F0F8),
                  const Color(0xFF3F7199),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: serviceMetric(
                  servedItems.length,
                  'Đã phục vụ',
                  Icons.check_circle_outline_rounded,
                  const Color(0xFFF0F2F5),
                  const Color(0xFF596273),
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          TextField(
            onChanged: (value) => setState(() => serviceQuery = value),
            decoration: const InputDecoration(
              hintText: 'Tìm theo tên món hoặc mã bàn',
              prefixIcon: Icon(Icons.search_rounded),
              isDense: true,
            ),
          ),
          const SizedBox(height: 10),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                serviceFilterChip('all', 'Tất cả', visibleItems.length),
                const SizedBox(width: 8),
                serviceFilterChip('ready', 'Cần mang ra', readyItems.length),
                const SizedBox(width: 8),
                serviceFilterChip(
                  'kitchen',
                  'Ở bếp',
                  preparingItems.length + cookingItems.length,
                ),
                const SizedBox(width: 8),
                serviceFilterChip('served', 'Đã phục vụ', servedItems.length),
              ],
            ),
          ),
          const SizedBox(height: 18),
          if (filteredCount == 0)
            serviceEmptyState(
              query.isEmpty && items.isEmpty
                  ? Icons.receipt_long_outlined
                  : Icons.search_off_rounded,
              query.isEmpty && items.isEmpty
                  ? 'Chưa có món được gọi'
                  : 'Không tìm thấy món phù hợp',
              query.isEmpty && items.isEmpty
                  ? 'Đơn mới sẽ xuất hiện tại đây sau khi được gửi.'
                  : 'Thử từ khóa khác hoặc đổi bộ lọc.',
            ),
          if (filteredCount > 0 &&
              (serviceFilter == 'all' || serviceFilter == 'ready')) ...[
            serviceSectionTitle('Cần mang ra', readyItems.length),
            if (readyItems.isEmpty)
              serviceEmptyState(
                Icons.check_circle_outline_rounded,
                'Chưa có món bếp hoàn tất',
                'Món đã xong sẽ xuất hiện ở đây.',
              )
            else
              for (final entry in groups.entries)
                if (entry.value.any((item) => item['status'] == 'completed'))
                  readyTableCard(
                    entry.key,
                    entry.value
                        .where((item) => item['status'] == 'completed')
                        .toList(),
                  ),
          ],
          if (filteredCount > 0 &&
              (serviceFilter == 'all' || serviceFilter == 'kitchen') &&
              preparingItems.isNotEmpty) ...[
            const SizedBox(height: 22),
            serviceSectionTitle('Đang chờ bếp', preparingItems.length),
            for (final entry in groups.entries)
              if (entry.value.any((item) => item['status'] == 'preparing'))
                serviceTableGroup(
                  entry.key,
                  entry.value
                      .where((item) => item['status'] == 'preparing')
                      .toList(),
                  'preparing',
                ),
          ],
          if (filteredCount > 0 &&
              (serviceFilter == 'all' || serviceFilter == 'kitchen') &&
              cookingItems.isNotEmpty) ...[
            const SizedBox(height: 22),
            serviceSectionTitle('Đang chế biến', cookingItems.length),
            for (final entry in groups.entries)
              if (entry.value.any((item) => item['status'] == 'cooking'))
                serviceTableGroup(
                  entry.key,
                  entry.value
                      .where((item) => item['status'] == 'cooking')
                      .toList(),
                  'cooking',
                ),
          ],
          if (filteredCount > 0 &&
              (serviceFilter == 'all' || serviceFilter == 'served') &&
              servedItems.isNotEmpty) ...[
            const SizedBox(height: 22),
            serviceSectionTitle('Đã phục vụ', servedItems.length),
            for (final entry in groups.entries)
              if (entry.value.any((item) => item['status'] == 'served'))
                serviceTableGroup(
                  entry.key,
                  entry.value
                      .where((item) => item['status'] == 'served')
                      .toList(),
                  'served',
                ),
          ],
        ],
      ),
    );
  }

  Widget serviceFilterChip(String value, String label, int count) => ChoiceChip(
    selected: serviceFilter == value,
    label: Text('$label · $count'),
    onSelected: (_) => setState(() => serviceFilter = value),
  );

  Widget serviceMetric(
    int value,
    String label,
    IconData icon,
    Color background,
    Color foreground,
  ) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
    decoration: BoxDecoration(
      color: background,
      borderRadius: BorderRadius.circular(16),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 18, color: foreground),
        const SizedBox(height: 9),
        Text(
          '$value',
          style: TextStyle(
            color: foreground,
            fontSize: 21,
            height: 1,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: 5),
        Text(
          label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 11, color: Color(0xFF596273)),
        ),
      ],
    ),
  );

  Widget serviceSectionTitle(String title, int count) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Row(
      children: [
        Expanded(
          child: Text(
            title,
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
          ),
        ),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
          decoration: BoxDecoration(
            color: const Color(0xFFE6F0F8),
            borderRadius: BorderRadius.circular(999),
          ),
          child: Text(
            '$count món',
            style: const TextStyle(
              color: Color(0xFF294E6C),
              fontSize: 11,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    ),
  );

  Widget serviceEmptyState(
    IconData icon,
    String title,
    String subtitle,
  ) => Container(
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(18),
      border: Border.all(color: const Color(0xFFE3EAF0)),
    ),
    child: Row(
      children: [
        CircleAvatar(
          radius: 22,
          backgroundColor: const Color(0xFFE7F4EF),
          child: Icon(icon, color: const Color(0xFF176B5B), size: 22),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(height: 3),
              Text(
                subtitle,
                style: const TextStyle(fontSize: 12, color: Color(0xFF68717D)),
              ),
            ],
          ),
        ),
      ],
    ),
  );

  Widget readyTableCard(String tableCode, List<Map<String, dynamic>> ready) =>
      Card(
        color: Colors.white,
        margin: const EdgeInsets.only(bottom: 10),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const CircleAvatar(
                    radius: 18,
                    backgroundColor: Color(0xFFE7F4EF),
                    child: Icon(
                      Icons.room_service_outlined,
                      color: Color(0xFF176B5B),
                      size: 19,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Bàn $tableCode',
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                        Text(
                          '${ready.length} món đã sẵn sàng',
                          style: const TextStyle(
                            fontSize: 12,
                            color: Color(0xFF68717D),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const Icon(
                    Icons.notifications_active_outlined,
                    color: Color(0xFF176B5B),
                  ),
                ],
              ),
              const Divider(height: 22),
              for (var index = 0; index < ready.length; index++) ...[
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        ready[index]['name'] as String,
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      '× ${ready[index]['quantity']}',
                      style: const TextStyle(
                        color: Color(0xFF596273),
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
                if ((ready[index]['customerNote'] as String? ?? '')
                    .trim()
                    .isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      'Ghi chú: ${ready[index]['customerNote']}',
                      style: const TextStyle(
                        fontSize: 12,
                        color: Color(0xFF68717D),
                      ),
                    ),
                  ),
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: FilledButton.icon(
                    onPressed: busy
                        ? null
                        : () => mutate(
                            () => api.serve(ready[index]['id'] as int),
                            'Đã xác nhận phục vụ.',
                          ),
                    icon: const Icon(Icons.check_rounded),
                    label: const Text('Xác nhận đã phục vụ'),
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size.fromHeight(48),
                    ),
                  ),
                ),
                if (index != ready.length - 1) const Divider(height: 24),
              ],
            ],
          ),
        ),
      );

  Widget serviceTableGroup(
    String tableCode,
    List<Map<String, dynamic>> tableItems,
    String status,
  ) => Card(
    color: Colors.white,
    margin: const EdgeInsets.only(bottom: 8),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.table_restaurant_outlined, size: 18),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Bàn $tableCode',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
              ),
              Text(
                '${tableItems.length} món',
                style: const TextStyle(fontSize: 12, color: Color(0xFF68717D)),
              ),
            ],
          ),
          const Divider(height: 18),
          for (var index = 0; index < tableItems.length; index++) ...[
            if (index > 0) const SizedBox(height: 10),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${tableItems[index]['name']} × ${tableItems[index]['quantity']}',
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                      Text(
                        '${itemStatus(status)} · ${staffMoney(num.parse(tableItems[index]['unitPrice'].toString()) * (tableItems[index]['quantity'] as num))}',
                        style: const TextStyle(
                          fontSize: 12,
                          color: Color(0xFF68717D),
                        ),
                      ),
                      if ((tableItems[index]['customerNote'] as String? ?? '')
                          .trim()
                          .isNotEmpty)
                        Text(
                          'Ghi chú: ${tableItems[index]['customerNote']}',
                          style: const TextStyle(
                            fontSize: 12,
                            color: Color(0xFF68717D),
                          ),
                        ),
                    ],
                  ),
                ),
                if (status == 'served')
                  const Icon(
                    Icons.check_circle_rounded,
                    color: Color(0xFF23886B),
                    size: 20,
                  ),
              ],
            ),
          ],
        ],
      ),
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
  final bool autoOpenChatbot;
  const OrderSheet({
    super.key,
    required this.table,
    required this.menu,
    required this.api,
    this.autoOpenChatbot = false,
  });
  @override
  State<OrderSheet> createState() => _OrderSheetState();
}

class _OrderSheetState extends State<OrderSheet> {
  final Map<int, int> cart = {};
  bool sending = false;
  String? error, requestId;
  @override
  void initState() {
    super.initState();
    if (widget.autoOpenChatbot) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) openChatbot();
      });
    }
  }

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
