import { OrderController } from "./controllers/order.controller.js";
import { MenuController } from "./controllers/menu.controller.js";
import { MenuRepository } from "./repositories/menu.repository.js";
import { OrderRepository } from "./repositories/order.repository.js";
import { OrderService } from "./services/order.service.js";
import {db} from './infrastructure/database.js';
import type {Pool} from 'mysql2/promise';

export function createContainer(database: Pool = db) {
  const menuRepository = new MenuRepository(database);
  const orderRepository = new OrderRepository(database);
  const orderService = new OrderService(orderRepository);

  return {
    menuController: new MenuController(menuRepository),
    orderController: new OrderController(orderService)
  };
}

